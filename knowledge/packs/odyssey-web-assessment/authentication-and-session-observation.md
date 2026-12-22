# Authentication and session observation

Use 401 challenges, administrative redirects, login form metadata and cookie attributes to map apparent authentication boundaries. A response may set authority-bearing or harmless cookies; naming is a clue, not proof of function. Flag checks apply to every observed cookie and SameSite checks attribute presence. Suitability depends on purpose and application policy.

Cite the response, cookie name, domain, path and relevant attribute without quoting any secret or value. A pre-login cookie may differ from an authenticated session. Keep session purpose, credential handling and authorization enforcement unresolved where evidence is absent. Credential submission or identity/session testing requires a separate qualified profile and scope.
