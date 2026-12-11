# Error responses

For the terms, see [Terms](./CommercetoolsFrontendIntegration.md#terms).

Every endpoint of the processor returns errors in the same JSON format. This page describes the format. Each endpoint page lists its error codes and the action of the shop for each code.

## Format

```json
{
  "statusCode": 400,
  "message": "Rechnungsadresse kann nicht gefunden werden.",
  "errors": [
    {
      "code": "InvalidBillingAddress",
      "message": "Rechnungsadresse kann nicht gefunden werden.",
      "fields": { "webShopId": "1.de.1234.1" }
    },
    {
      "code": "InvalidShippingAddress",
      "message": "Lieferadresse kann nicht gefunden werden.",
      "fields": { "webShopId": "1.de.1234.1" }
    },
    {
      "code": "AddressesUnmatched",
      "message": "Liefer- und Rechnungsadresse sind nicht identisch oder nicht in Deutschland.",
      "fields": { "webShopId": "1.de.1234.1" }
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `statusCode` | The HTTP status of the response. |
| `message` | The `message` of the first entry in `errors`. |
| `errors` | The list of errors. The list has one or more entries. |
| `errors[].code` | The error code. Use this field to select the action of the shop. |
| `errors[].message` | A text that describes the error. Some texts are in English, some are in German. Do not use this text to select an action. |
| `errors[].fields` | Optional. More data about the error. The endpoint pages describe the fields where they help. |

## Rules for the shop

- If the response has more than one entry in `errors`, examine each entry. Do not use only `errors[0].code`. For example, [Get Payment Method](./GetPaymentMethod.md#error-responses) returns `InvalidBillingAddress`, `InvalidShippingAddress` and `AddressesUnmatched` in one response if the cart has no addresses.
- All entries of one response have the same HTTP status.
- If commercetools returns an error to the connector, the connector passes it on. Then `code` is the HTTP status as a number, for example `404` or `409`. `fields` is then a list of the commercetools errors, for example with `ResourceNotFound` or `ConcurrentModification`.
- `503 EasyCreditUnavailable` has the header `Retry-After` with the seconds until the next attempt. No other error has this header.
- If the processor gets an error that it does not expect, it returns `500` with the code `General`. This also occurs for a request with the header `Content-Type: application/json` and no body. Exception: [Express Return](./ExpressReturn.md) accepts this request.

## Authentication errors

The endpoints that need an access token return these errors:

| Status | Code | Cause | Shop action |
| --- | --- | --- | --- |
| `401` | `invalid_token` | The access token is missing or not valid. | Get a new access token, then send the request again. |
| `403` | `insufficient_scope` | The access token is valid, but its scopes are not sufficient. `fields.validAuthorities` lists the scopes that the endpoint accepts. | Give the API client one of these scopes. |

These responses also have the fields `error` (the code) and `error_description` (the message), as OAuth 2.0 requires.

The endpoints that use a session (`X-Session-Id`) return `401 invalid_token` if the session is missing, not valid or expired.
