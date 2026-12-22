# API and authorization review

Map schema/version, route/method, resource identity, roles, scopes and expected access decisions. Distinguish discovered endpoints from observed responses. Build the role/object/action matrix before evaluating authorization; use explicit owner-approved test identities and fixtures only when the qualified profile supports them.

Compare equivalent authorized samples: expected denial or allowed access, status, actual returned data and any recorded side effect. A 200 may be a catch-all or empty result; 401/403 may be correct. Schema, CORS and input differences alone do not prove a bypass. Document the exact evidence and missing cells; keep unauthorized private read/write or cross-role claims unresolved absent evidence. Field read-only anonymous results can map candidate routes and controls; authenticated or changing-input tests need their own qualified profile.
