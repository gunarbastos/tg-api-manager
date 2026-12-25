export const guidance = {
  invalid_json:
    "Invalid documentation JSON. Fix the JSON or remove the fragment.",
  invalid_path:
    "Invalid public path. Use a path starting with / without a query or fragment.",
  duplicate_operation:
    "Two requests publish the same operation. Edit the path or omit one request.",
  unsupported_method:
    "QUERY requires OpenAPI 3.2. Switch versions or omit the request.",
  missing_path_parameter:
    "A path parameter will be generated as a string. Define its type and description.",
  excluded_ancestor:
    "An ancestor excludes this request. Enable publication there or exclude the request.",
  invalid_schema:
    "Schema rendering may fail. Correct the indicated schema keyword or type.",
  missing_schema:
    "A schema reference cannot be resolved. Define the model or change the reference.",
  external_reference:
    "External references are blocked. Use a local component schema.",
  invalid_scheme:
    "Authorization may fail. Check the security scheme type and required properties.",
  missing_scheme:
    "An authorization scheme is missing. Define the scheme or change the requirement.",
  invalid_security:
    "Security requirements may be ignored. Use a list of schemes and valid scope arrays.",
  invalid_body:
    "The request body may not render. Define content with a media type.",
  invalid_response:
    "The response may not render. Check its description and content.",
  invalid_status:
    "The response key may be ignored. Use an HTTP status, a range such as 2XX or default.",
  invalid_media:
    "Media content may be ignored. Check the media type and definition.",
  invalid_parameter:
    "The parameter may be ignored or serialized incorrectly. Check its location, name and schema.",
  invalid_server:
    "Try it out may use the wrong server. Check URLs and server variable defaults.",
  version_feature:
    "This feature requires OpenAPI 3.2. Switch versions or adjust the definition.",
  fallback_response:
    "A generic response will be generated. Document the expected response.",
  path_mismatch:
    "Public and request paths differ. Review both paths before synchronizing.",
  query_mismatch:
    "Query parameters differ. Review the parameter names before synchronizing.",
  body_mismatch:
    "The request has an undocumented body. Review the request body definition.",
  auth_mismatch:
    "The request uses authentication without documented security. Review the security requirements.",
  example_mismatch:
    "The example status has no matching response. Review the documented statuses.",
  component_conflict:
    "Definitions share a component name. Rename one to prevent overwriting it.",
  no_operations:
    "No operations can be published. Include a request and its ancestors.",
  missing_description:
    "This operation has no description. Add a summary or description.",
  missing_example:
    "There are no published examples. Consider adding an example.",
  invalid_example:
    "An example cannot be published exactly. Review its JSON, name and media type or exclude it.",
  payload_omitted:
    "The executable payload is excluded from this example. Document its schema instead.",
  try_disabled:
    "Try it out is unavailable for this payload. Review encoding, part order and header compatibility.",
  schema_bounds:
    "Schema limits conflict. Check the minimum and maximum values.",
  invalid_tags: "Tags may not render. Give each tag a unique name.",
  duplicate_operation_id:
    "Operation identifiers conflict. Give each operation a unique ID.",
} as const;
