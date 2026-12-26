// Status names follow https://www.iana.org/assignments/http-status-codes
// Keep the wire reason separate, even for registered codes.
const standard: Partial<Record<number, [string, string]>> = {
  100: ["Continue", "The client may continue sending the request body."],
  101: [
    "Switching Protocols",
    "The server accepted the requested protocol switch.",
  ],
  102: ["Processing", "The server is still processing the operation."],
  103: ["Early Hints", "The server supplied preliminary response headers."],
  104: [
    "Upload Resumption Supported",
    "The server supports resuming this upload.",
  ],
  200: ["OK", "The request succeeded."],
  201: ["Created", "The request created one or more resources."],
  202: ["Accepted", "The server accepted the request for later processing."],
  203: [
    "Non-Authoritative Information",
    "A proxy transformed the origin response.",
  ],
  204: ["No Content", "The operation succeeded without response content."],
  205: [
    "Reset Content",
    "The operation succeeded and the client should reset its view.",
  ],
  206: ["Partial Content", "The server returned requested data ranges."],
  207: ["Multi-Status", "The body reports outcomes for multiple operations."],
  208: [
    "Already Reported",
    "An earlier part of the response already listed these resources.",
  ],
  226: [
    "IM Used",
    "The server applied instance manipulations to the representation.",
  ],
  300: ["Multiple Choices", "Several representations are available."],
  301: ["Moved Permanently", "The resource has a new permanent URI."],
  302: ["Found", "The resource is temporarily available at another URI."],
  303: ["See Other", "Retrieve another resource for an indirect response."],
  304: ["Not Modified", "The client can reuse its stored representation."],
  305: ["Use Proxy", "The response specifies a proxy for this resource."],
  307: [
    "Temporary Redirect",
    "Repeat the request at another URI with the same method.",
  ],
  308: [
    "Permanent Redirect",
    "Use the new permanent URI with the same method.",
  ],
  400: [
    "Bad Request",
    "The server rejected the request due to a client error.",
  ],
  401: [
    "Unauthorized",
    "The request lacks valid credentials for this resource.",
  ],
  402: ["Payment Required", "This status is reserved for future use."],
  403: ["Forbidden", "The server understood the request and refused it."],
  404: [
    "Not Found",
    "The server could not find the resource or declined to disclose it.",
  ],
  405: ["Method Not Allowed", "The resource does not support this method."],
  406: [
    "Not Acceptable",
    "No available representation satisfies the requested preferences.",
  ],
  407: [
    "Proxy Authentication Required",
    "The proxy requires valid credentials.",
  ],
  408: [
    "Request Timeout",
    "The server did not receive the complete request in time.",
  ],
  409: ["Conflict", "The request conflicts with the current resource state."],
  410: [
    "Gone",
    "The resource is no longer available and likely will remain unavailable.",
  ],
  411: ["Length Required", "The server requires a Content-Length header."],
  412: ["Precondition Failed", "A request precondition evaluated to false."],
  413: ["Content Too Large", "The body exceeds what the server will process."],
  414: [
    "URI Too Long",
    "The request URI exceeds what the server will process.",
  ],
  415: [
    "Unsupported Media Type",
    "The resource does not support this content format.",
  ],
  416: [
    "Range Not Satisfiable",
    "The server cannot serve the requested ranges.",
  ],
  417: [
    "Expectation Failed",
    "The server cannot meet the request expectation.",
  ],
  421: [
    "Misdirected Request",
    "The server cannot serve this request on this connection.",
  ],
  422: [
    "Unprocessable Content",
    "The server understood the content but could not apply its instructions.",
  ],
  423: ["Locked", "A lock prevents the operation."],
  424: [
    "Failed Dependency",
    "The operation depended on another operation that failed.",
  ],
  425: ["Too Early", "The server declined to risk replaying the request."],
  426: ["Upgrade Required", "The server requires a different protocol."],
  428: ["Precondition Required", "The server requires a conditional request."],
  429: ["Too Many Requests", "The client exceeded a request rate limit."],
  431: [
    "Request Header Fields Too Large",
    "One or more request headers exceed the server limit.",
  ],
  451: ["Unavailable For Legal Reasons", "A legal demand prevents access."],
  500: [
    "Internal Server Error",
    "An unexpected server condition prevented completion.",
  ],
  501: [
    "Not Implemented",
    "The server lacks functionality needed for this request.",
  ],
  502: ["Bad Gateway", "A gateway received an invalid upstream response."],
  503: [
    "Service Unavailable",
    "The service is temporarily unable to handle the request.",
  ],
  504: [
    "Gateway Timeout",
    "A gateway timed out waiting for an upstream response.",
  ],
  505: [
    "HTTP Version Not Supported",
    "The server does not support the HTTP major version.",
  ],
  506: [
    "Variant Also Negotiates",
    "The selected variant participates in content negotiation itself.",
  ],
  507: [
    "Insufficient Storage",
    "The server lacks space for the required representation.",
  ],
  508: ["Loop Detected", "The server detected a processing loop."],
  510: [
    "Not Extended",
    "The request lacks an extension required by the server.",
  ],
  511: [
    "Network Authentication Required",
    "Network access requires authentication.",
  ],
};

export function statusInfo(code: number, received?: string) {
  const category = [
    "informational",
    "success",
    "redirection",
    "client error",
    "server error",
  ][Math.floor(code / 100) - 1];
  const [name, description] = standard[code] ?? [];
  return { code, received: received || undefined, name, description, category };
}
