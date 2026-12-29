# Maintaining the OpenAPI API Contract

SeerrNG loads [`seerr-api.yml`](../../seerr-api.yml) through
`express-openapi-validator` with request validation enabled. The specification
therefore controls which requests reach route handlers as well as documenting
the API. A schema that only resembles a response object can reject a valid
request before the handler sees it.

## Match each route to runtime behavior

For every changed path and method, compare the schema with both sides of the
route:

- **Request input:** inspect the route's body parser and validation helpers.
  Define a request schema for the fields callers may send. Do not reuse a full
  response entity when the accepted payload is narrower. For example,
  `PUT /user/{userId}` accepts a local username and permission bitmask, while
  its response is a filtered `User` object.
- **Response output:** trace the actual serializer and permission checks.
  `User.filter()` removes credentials, `User.publicFilter()` limits embedded
  identities, and `filterEntityResponse()` recursively applies those public
  projections. Media responses also remove operational identifiers that the
  caller cannot manage.
- **Field shape:** verify exact property names, types, enum values, nullability,
  optionality, and whether a value is an object or an array against the entity,
  interface, and mapping function that produce it.

Keep permission-dependent fields documented as optional and describe when they
are present. Do not add provider credentials, password-reset values, raw
download-client identifiers, or fields that the runtime projection removes.
Where an identifier is safely exposed only as an opaque alias, describe that
alias rather than the private source value.

## Keep related schemas in sync

When an entity or API type changes, search all of its route and schema uses.
Check list wrappers as well as item schemas so an array is not wrapped in a
second array. Keep request and response models separate when they have
different permissions or validation rules, and update nested service, season,
and provider shapes alongside their parent models.

For selected upstream changes, review the proposed behavior against SeerrNG's
own routes and filters instead of copying a schema wholesale.
Source: upstream [Seerr PR #2700](https://github.com/seerr-team/seerr/pull/2700), contributed by [@electather](https://github.com/electather). The PR identified differences
between the OpenAPI definitions and live API responses, then closed without
merging. SeerrNG independently adapted and verified the same class of contract
corrections against its own routes, filters, and response tests in
[PR #429](https://github.com/snapetech-org/seerrng/pull/429); the fork's
implementation is not a copy of the unmerged upstream patch.

## Review checklist

- Confirm the endpoint is implemented and the OpenAPI operation uses the same
  request and response shape as its route.
- Confirm local `$ref` values resolve and array/object wrappers match the
  runtime model.
- Confirm sensitive values are absent from response schemas and
  permission-dependent fields have clear presence conditions.
- Update the README or operator documentation when the contract changes how
  clients validate or interpret an endpoint.
- Add a release note for API changes visible to clients and record upstream
  provenance in the public PR description.

## Sources and attribution

This guide is maintained for SeerrNG by snapetech and SeerrNG contributors.
Inherited Seerr, Jellyseerr and Overseerr work retains its original credit; see
[NOTICE](https://github.com/snapetech-org/seerrng/blob/main/NOTICE.md) and the
[upstream source ledger](https://github.com/snapetech-org/seerrng/blob/main/UPSTREAM_ATTRIBUTION.md).

Feature context and source credit (a report or proposal does not by itself prove
that upstream or a released SeerrNG version implements the behavior):

- [Upstream Seerr PR #2700](https://github.com/seerr-team/seerr/pull/2700) — [@electather](https://github.com/electather) contributed schema corrections upstream; SeerrNG independently adapted and verified the contract behavior described above. The upstream PR closed without merging.
- [Upstream Seerr issue #3298](https://github.com/seerr-team/seerr/issues/3298) — [@Billos](https://github.com/Billos).
- [Upstream Seerr PR #3425](https://github.com/seerr-team/seerr/pull/3425) — [@Arul1998](https://github.com/Arul1998).
- [Upstream Seerr PR #3635](https://github.com/seerr-team/seerr/pull/3635) — [@Jocelyn017](https://github.com/Jocelyn017).
- [Related report or contribution](https://github.com/snapetech-org/seerrng/pull/429).

[Back to the Seerr / SeerrNG feature comparison](../feature-comparison.md).
