### Security and magazine fixes

- Reject the unsupported `X-API-User` header whenever an API key is supplied, so clients cannot mistake the service key's owner-bound authorization for user impersonation.
- Search Google Books magazine results without combining a title-only operator with the magazine filter.
- Permit service ID `0` in the magazine-cover API contract, matching the route's non-negative ID validation.
- Recognize every configured notification agent in Lumen's setup checklist.
