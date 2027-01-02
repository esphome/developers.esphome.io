---
title: "Handling requests and streaming responses with web_server_idf"
---

A component can answer requests on the shared web server with a handler, see [Request handlers](#request-handlers),
and on ESP32 it can keep a response open as a stream.

## Streaming responses

`web_server_idf::AsyncStreamResponse` keeps one HTTP response open for as long as the client stays connected and
lets a component write to it from the main loop without blocking. The web server's event stream (`/events`) is
built on it. It exists only on ESP32 (ESP-IDF), in `esphome/components/web_server_idf/web_server_idf.h`, and only on a
plain HTTP server: writes go straight to the socket, which would bypass TLS, so on an HTTPS server `begin()` answers
501 and the stream never attaches.

Use it for a response that has no end, such as a live audio or sensor stream. A normal request that sends a
reply and finishes does not need it.

### Lifecycle

1. **Start, in the request handler (HTTP server task).** Allocate the response and call `begin()` once with the
   status, the content type and any extra headers. `begin()` sends the response head and makes the object the
   session's context. Hand the pointer to the main loop, for example through a slot guarded by a mutex or an
   atomic, and return from the handler.
2. **Wait until it is attached.** The HTTP server commits the session context only after the handler returns.
   Write only once `is_attached()` is true.
3. **Write from the main loop.** `write()` never blocks. It returns the number of bytes accepted, which can be
   fewer than offered; keep the rest and continue from there. `0` means the socket is full right now; `-1` means
   the stream failed and is closing. Writes that make no progress for `SEND_STALL_TIMEOUT_MS` (20 s) close the
   stream.
4. **Call `loop()` on every main loop pass.** It keeps the session fresh in the HTTP server's least recently used
   list, so idle sockets are purged before a live stream, and it retries a pending close.
5. **Close and delete.** Call `close()` to end the stream; it is safe to call more than once. Delete the object
   only once `safe_to_delete()` is true, which waits until the session is gone and no queued server work still
   points at it. The class has no virtual destructor, so delete it through the type it was created as.

The example serves one client at a time and answers any other request with 503 while a stream is open, so a
second client never replaces a stream that is still in use. `busy_` and `pending_` are `std::atomic` members.

```cpp
static constexpr HttpHeader STREAM_HEADERS[] = {
    {"Cache-Control", "no-store"},
    {"Connection", "close"},
};

void MyStream::handleRequest(AsyncWebServerRequest *request) {  // HTTP server task
  if (this->busy_.exchange(true)) {  // one client at a time; loop() clears it after the delete
    request->send(503);
    return;
  }
  auto *stream = new AsyncStreamResponse();
  stream->begin(request, HTTPD_200, "application/octet-stream", STREAM_HEADERS);
  this->pending_.store(stream);  // picked up by loop()
}

void MyStream::loop() {  // main loop
  if (AsyncStreamResponse *stream = this->pending_.exchange(nullptr)) {
    this->stream_ = stream;
    this->pos_ = 0;  // a new client starts from the beginning
  }
  if (this->stream_ == nullptr)
    return;
  this->stream_->loop();
  if (this->stream_->is_attached() && !this->stream_->is_closing()) {
    if (this->pos_ == this->len_) {
      this->stream_->close();  // nothing more to send, including an empty payload
    } else {
      ssize_t sent = this->stream_->write(this->data_ + this->pos_, this->len_ - this->pos_);
      if (sent > 0)
        this->pos_ += sent;
      // sent == 0: socket full, retry next pass; sent < 0: the stream failed and is already closing
    }
  }
  if (this->stream_->safe_to_delete()) {
    delete this->stream_;
    this->stream_ = nullptr;
    this->busy_.store(false);
  }
}
```

### Raw and chunked bodies

Without a `Transfer-Encoding` header the body is raw bytes and the stream ends when the connection closes, which
suits an endless stream (send `Connection: close`). For a chunked response, pass
`{"Transfer-Encoding", "chunked"}` as the first header and frame each chunk yourself, as the event stream does.

### Sockets

A component that keeps streaming clients open registers them during config validation with
`web_server_base.add_httpd_clients(count, consumer)`. It counts them as TCP sockets for the network stack and raises
the HTTP server's client limit; the shared listening socket is already counted by `web_server_base`:

```python
from esphome.components import web_server_base

def _register_httpd_clients(config: ConfigType) -> ConfigType:
    web_server_base.add_httpd_clients(config[CONF_MAX_CLIENTS], DOMAIN)
    return config

CONFIG_SCHEMA = cv.All(cv.Schema({...}), _register_httpd_clients)
```

See the [Socket Consumption API](/architecture/components/socket_consumption_api/) for other sockets.

## Request handlers

A component serves requests on the shared web server by adding an `AsyncWebHandler` to `web_server_base`. The
component lists `web_server_base` in `AUTO_LOAD` and takes the server through its constructor, like `captive_portal`
and `prometheus`; its `setup()` calls `init()`, which starts the server on its first call, and then `add_handler()`.
Call `add_handler()` from the main loop; the server may already be answering requests. A handler is never removed, so
it must stay valid for as long as the device runs.
`canHandle()` decides whether the handler takes a request, `handleBody()` receives a raw body, and `handleRequest()`
answers. The first handler whose `canHandle()` returns true gets the request; without one the reply is 404, except
that `web_server` redirects a GET to its page while its captive portal access point is up.

```cpp
class MyApi : public Component, public AsyncWebHandler {
 public:
  explicit MyApi(web_server_base::WebServerBase *base) : base_(base) {}
  void setup() override {
    this->base_->init();
    this->base_->add_handler(this);
  }
  // After the network interfaces, like the other users of the web server
  float get_setup_priority() const override { return setup_priority::WIFI - 1.0f; }

  bool canHandle(AsyncWebServerRequest *request) const override {
    return request->method() == HTTP_PUT && request->encoded_url() == "/api/settings";
  }

  // HTTP server task; once per chunk, so do not assume one call per body
  void handleBody(AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) override {
    if (index == 0)
      this->body_.clear();  // a request that ended early never reached handleRequest()
    if (total <= MAX_BODY)
      this->body_.append(reinterpret_cast<const char *>(data), len);
  }

  void handleRequest(AsyncWebServerRequest *request) override {  // HTTP server task
    std::string body = std::move(this->body_);
    this->body_.clear();
    // Empty, too long, or left over from a request that ended early: handleBody() did not collect this body
    if (body.empty() || body.size() != request->contentLength()) {
      request->send(400);
      return;
    }
    // Parse and apply on the main loop
    this->defer([this, body = std::move(body)]() { this->apply_settings_(body); });
    request->send(204);
  }

 protected:
  static constexpr size_t MAX_BODY = 1024;
  web_server_base::WebServerBase *base_;
  std::string body_;
  void apply_settings_(const std::string &json);
};
```

The code generation passes the server, as `prometheus` does:

```python
from esphome.components import web_server_base
from esphome.components.web_server_base import CONF_WEB_SERVER_BASE_ID

AUTO_LOAD = ["web_server_base"]

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(MyApi),
        cv.GenerateID(CONF_WEB_SERVER_BASE_ID): cv.use_id(web_server_base.WebServerBase),
    }
).extend(cv.COMPONENT_SCHEMA)


async def to_code(config: ConfigType) -> None:
    base = await cg.get_variable(config[CONF_WEB_SERVER_BASE_ID])
    await cg.new_component(config, base)
```

The example is for ESP32: on the other platforms the URL is read with `request->url()` instead of `encoded_url()`.
`encoded_url()` points into the request and keeps escapes such as `%20`, so compare it with the encoded path.
`url_to()` decodes the URL into a buffer of `AsyncWebServerRequest::URL_BUF_SIZE` bytes, which is large for the HTTP
server task's small stack; use it only when the decoded text is needed.

On ESP32, `send()` and `beginResponse()` support only the status codes 200, 204, 400, 401, 403, 404, 405, 409, 422
and 503, and send any other code as 500.

### Methods

On ESP32, GET, POST, PUT, DELETE and OPTIONS reach the handlers. Any other method, such as PATCH, is
answered with 405 before any handler sees it. The other platforms use ESPAsyncWebServer, which passes every method on.
Check `request->method()` in `canHandle()` as well as the URL, or the handler also receives methods it was not written
for.

A handler that should answer a wrong method with 405 and an `Allow` header matches only the URL in `canHandle()` and
sends the 405 itself in `handleRequest()`. Returning false from `canHandle()` for the method gives the client a 404.

### Bodies on ESP32

POST, PUT and DELETE bodies are treated the same way, by their `Content-Type`:

- `application/x-www-form-urlencoded`, or no `Content-Type`: read as arguments, then `handleRequest()` is called.
  Such a body may be at most `CONFIG_HTTPD_MAX_REQ_HDR_LEN` bytes, otherwise the reply is 400.
- Any other type, such as `application/json`: passed raw to `handleBody(request, data, len, index, total)` in chunks,
  then `handleRequest()` is called. `index` is the offset of the chunk and `total` the length of the whole body.
- `multipart/form-data`: passed to `handleUpload()` when web server OTA is enabled, otherwise raw to `handleBody()`.

ESPAsyncWebServer passes a body without a `Content-Type` raw to `handleBody()`, so clients should always send one.

POST and PUT need a `Content-Length`; without one the reply is 411. A DELETE without a body may leave it out. A
chunked body (`Transfer-Encoding: chunked`) is refused with 411 and the connection is closed.

### Threads

Handlers run outside the main loop on every platform, on the HTTP server's task on ESP32. Hand work that
touches entities or other components to the main loop, for example with `defer()`, as described in
[Threading](/architecture/overview/#threading).

### Login and origins

`add_handler()` wraps the handler in the web server's checks: a cross-origin browser request
from an origin that is not allowed gets 403, and when `web_server` has a login, a request without valid credentials
gets 401. The checks run after `canHandle()` and before `handleBody()`, `handleUpload()` and `handleRequest()`, so a
rejected request never reaches them. `add_handler_without_auth()` skips both checks; use it only for endpoints that are
meant to be open, such as a captive portal.

PUT and DELETE reach handlers on ESP32 in ESPHome 2027.1.0 and later (esphome/esphome#25018).
`send(405)` is supported on ESP32 in ESPHome 2027.1.0 and later (esphome/esphome#25030).
Adding a handler while the server answers requests is safe on ESP32 in ESPHome 2027.1.0 and later
(esphome/esphome#25197).
