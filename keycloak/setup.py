#!/usr/bin/env python3
"""
ICPH Form Builder bootstrap for a local Keycloak (stdlib only, runs in python:3.12-alpine).

Creates:
  realm   icph (login theme: icph)
    - realm roles  icph-admin, icph-study-lead, icph-field-agent
                   (carried in the standard realm_access.roles claim)
    - client       icph-form-builder (public SPA, Authorization Code + PKCE,
                   offline_access scope for offline sign-in)
    - users        studylead, studylead2, studylead3 -> icph-study-lead
                   dashboardadmin          -> icph-admin
                   fieldagent             -> icph-field-agent
Safe to re-run (409 Conflict is treated as 'already exists').

This is a local development setup: the default passwords are not secrets.
"""
import json, os, sys, time, urllib.parse, urllib.request, urllib.error

KC = os.environ.get("KC_URL", "http://keycloak:8080").rstrip("/")
PUB = os.environ.get("KC_PUBLIC_URL", "http://localhost:8080").rstrip("/")
KC_ADMIN = os.environ.get("KC_ADMIN_USERNAME", "admin")
KC_ADMIN_PW = os.environ.get("KC_ADMIN_PASSWORD", "password")
REALM = os.environ.get("KC_REALM", "icph")
CLIENT_ID = os.environ.get("KC_CLIENT_ID", "icph-form-builder")
DIRECTORY_CLIENT_ID = os.environ.get("KC_DIRECTORY_CLIENT_ID", "icph-user-directory")
DIRECTORY_CLIENT_SECRET = os.environ.get("KC_DIRECTORY_CLIENT_SECRET", "")
LOGIN_THEME = os.environ.get("KC_LOGIN_THEME", "icph")  # keycloak/themes/icph
# Browser-visible origins of the form builder, comma separated.
APP_URLS = [u.strip().rstrip("/") for u in os.environ.get("APP_URLS", "http://localhost:5174").split(",") if u.strip()]
ADMIN_ROLE, STUDY_LEAD_ROLE, FIELD_AGENT_ROLE = "icph-admin", "icph-study-lead", "icph-field-agent"
ROLES = [(ADMIN_ROLE, "Views the cross-project study status dashboard"),
         (STUDY_LEAD_ROLE, "Builds, publishes and reviews assigned study forms"),
         (FIELD_AGENT_ROLE, "Collects and reviews entries for published forms")]
# (username, password, first name, last name, role)
USERS = [(os.environ.get("APP_ADMIN_USERNAME", "studylead"), os.environ.get("APP_ADMIN_PASSWORD", "password"),
          "ICPH", "Study Lead", STUDY_LEAD_ROLE),
         (os.environ.get("APP_ADMIN2_USERNAME", "studylead2"), os.environ.get("APP_ADMIN2_PASSWORD", "password2"),
          "ICPH", "Study Lead Two", STUDY_LEAD_ROLE),
         (os.environ.get("APP_ADMIN3_USERNAME", "studylead3"), os.environ.get("APP_ADMIN3_PASSWORD", "password3"),
          "ICPH", "Study Lead Three", STUDY_LEAD_ROLE),
         (os.environ.get("APP_DASHBOARD_ADMIN_USERNAME", "dashboardadmin"), os.environ.get("APP_DASHBOARD_ADMIN_PASSWORD", "dashboardadmin"),
          "ICPH", "Dashboard Admin", ADMIN_ROLE),
         (os.environ.get("APP_FIELD_AGENT_USERNAME", "fieldagent"), os.environ.get("APP_FIELD_AGENT_PASSWORD", "password"),
          "Field", "Agent", FIELD_AGENT_ROLE),
         (os.environ.get("APP_FIELD_AGENT2_USERNAME", "fieldagent2"), os.environ.get("APP_FIELD_AGENT2_PASSWORD", "password2"),
          "Field", "Agent Two", FIELD_AGENT_ROLE),
         (os.environ.get("APP_FIELD_AGENT3_USERNAME", "fieldagent3"), os.environ.get("APP_FIELD_AGENT3_PASSWORD", "password3"),
          "Field", "Agent Three", FIELD_AGENT_ROLE)]
RESET_APP_USER_PASSWORDS = {
    username.strip()
    for username in os.environ.get("APP_RESET_PASSWORDS", "").split(",")
    if username.strip()
}

def http(method, url, body=None, ctype="application/json", token=None, ok=(200, 201, 204, 409)):
    data = None
    if body is not None:
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if body is not None:
        req.add_header("Content-Type", ctype)
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        if e.code in ok:
            return e.code, raw
        print(f"!! {method} {url} -> {e.code}: {raw[:500]}", flush=True)
        raise

def wait_for_kc():
    for _ in range(120):
        try:
            s, _ = http("GET", f"{KC}/realms/master/.well-known/openid-configuration")
            if s == 200:
                print("Keycloak is up.", flush=True)
                return
        except Exception:
            pass
        time.sleep(2)
    sys.exit("Keycloak did not come up in time")

def get_token():
    body = urllib.parse.urlencode({"grant_type": "password", "client_id": "admin-cli",
                                   "username": KC_ADMIN, "password": KC_ADMIN_PW})
    s, raw = http("POST", f"{KC}/realms/master/protocol/openid-connect/token",
                  body, "application/x-www-form-urlencoded")
    return json.loads(raw)["access_token"]

TOKEN = None
def api(method, path, body=None, ok=(200, 201, 204, 409)):
    return http(method, f"{KC}/admin{path}", body, "application/json", TOKEN, ok)

def jget(path):
    s, raw = api("GET", path)
    return json.loads(raw) if raw else None

def step(msg):
    print(f"--> {msg}", flush=True)

# --------------------------------------------------------------------------
wait_for_kc()
TOKEN = get_token()

# 1. realm -------------------------------------------------------------------
step(f"realm {REALM}")
api("POST", "/realms", {
    "realm": REALM, "enabled": True, "displayName": "ICPH Form Builder",
    "accessTokenLifespan": 300,
    # A working day, so a field agent who goes offline can resume without a new login.
    "ssoSessionIdleTimeout": 43200, "ssoSessionMaxLifespan": 43200,
})
# Applied separately so an existing realm picks these up too.
api("PUT", f"/realms/{REALM}", {
    "realm": REALM, "loginTheme": LOGIN_THEME,
    # The app asks for offline_access: its refresh token survives the browser
    # session, for 30 days without use and 60 days at most before a new login.
    "offlineSessionIdleTimeout": 30 * 86400,
    "offlineSessionMaxLifespanEnabled": True, "offlineSessionMaxLifespan": 60 * 86400,
})

# 2. roles (standard realm_access.roles claim, no custom mappers) ------------
step(f"realm roles {', '.join(r[0] for r in ROLES)}")
# Preserve existing role assignments while changing the old app-admin role's
# name. Keycloak role mappings reference its ID, so existing users become
# study leads when the role is renamed.
existing_roles = {role["name"]: role for role in jget(f"/realms/{REALM}/roles")}
if "icph-admin" in existing_roles and STUDY_LEAD_ROLE not in existing_roles:
    legacy_role = existing_roles["icph-admin"]
    api("PUT", f"/realms/{REALM}/roles-by-id/{legacy_role['id']}", {
        **legacy_role,
        "name": STUDY_LEAD_ROLE,
        "description": "Builds, publishes and reviews assigned study forms",
    })
for name, description in ROLES:
    api("POST", f"/realms/{REALM}/roles", {"name": name, "description": description})

# 3. client ------------------------------------------------------------------
step(f"client {CLIENT_ID} (public SPA) for {', '.join(APP_URLS)}")
client = {
    "clientId": CLIENT_ID, "name": "ICPH Form Builder", "protocol": "openid-connect",
    "publicClient": True, "standardFlowEnabled": True, "directAccessGrantsEnabled": False,
    "rootUrl": APP_URLS[0], "baseUrl": "/",
    "redirectUris": [f"{u}/*" for u in APP_URLS],
    "webOrigins": APP_URLS,
    "attributes": {"pkce.code.challenge.method": "S256",
                   "post.logout.redirect.uris": "##".join(f"{u}/*" for u in APP_URLS)},
}
api("POST", f"/realms/{REALM}/clients", client)
existing = jget(f"/realms/{REALM}/clients?clientId={CLIENT_ID}")[0]
# Re-apply so a changed APP_URLS takes effect on an existing realm.
api("PUT", f"/realms/{REALM}/clients/{existing['id']}", {**existing, **client})
# The app requests the offline_access scope; Keycloak refuses it unless the
# client offers it (users get the offline_access role through default roles).
offline_scope = next(s for s in jget(f"/realms/{REALM}/client-scopes") if s["name"] == "offline_access")
api("PUT", f"/realms/{REALM}/clients/{existing['id']}/optional-client-scopes/{offline_scope['id']}")

# 3b. private service account for username suggestions and explicit sharing.
# It can search users, but it cannot create accounts or change passwords.
if DIRECTORY_CLIENT_SECRET:
    step(f"client {DIRECTORY_CLIENT_ID} (read-only user directory)")
    directory_client = {
        "clientId": DIRECTORY_CLIENT_ID, "name": "ICPH User Directory",
        "protocol": "openid-connect", "enabled": True,
        "publicClient": False, "clientAuthenticatorType": "client-secret",
        "secret": DIRECTORY_CLIENT_SECRET, "serviceAccountsEnabled": True,
        "standardFlowEnabled": False, "directAccessGrantsEnabled": False,
    }
    api("POST", f"/realms/{REALM}/clients", directory_client)
    directory = jget(f"/realms/{REALM}/clients?clientId={DIRECTORY_CLIENT_ID}")[0]
    api("PUT", f"/realms/{REALM}/clients/{directory['id']}", {**directory, **directory_client})
    service_user = jget(f"/realms/{REALM}/users?username=service-account-{urllib.parse.quote(DIRECTORY_CLIENT_ID)}&exact=true")[0]
    realm_management = jget(f"/realms/{REALM}/clients?clientId=realm-management")[0]
    directory_roles = [
        jget(f"/realms/{REALM}/clients/{realm_management['id']}/roles/{name}")
        for name in ("query-users", "view-users")
    ]
    api("POST", f"/realms/{REALM}/users/{service_user['id']}/role-mappings/clients/{realm_management['id']}", directory_roles)

# 4. users -------------------------------------------------------------------
# Rename the old sample study-lead usernames in place so existing accounts keep
# their IDs, passwords, and role mappings. If a destination already exists,
# leave the legacy account untouched instead of risking an account collision.
legacy_study_lead_usernames = {
    "APP_ADMIN_USERNAME": ("admin", "studylead"),
    "APP_ADMIN2_USERNAME": ("admin2", "studylead2"),
    "APP_ADMIN3_USERNAME": ("admin3", "studylead3"),
}
rename_candidates = []
for username_env, (old_username, new_username) in legacy_study_lead_usernames.items():
    if os.environ.get(username_env):
        continue
    old_users = jget(f"/realms/{REALM}/users?username={urllib.parse.quote(old_username)}&exact=true")
    new_users = jget(f"/realms/{REALM}/users?username={urllib.parse.quote(new_username)}&exact=true")
    if old_users and not new_users:
        legacy_user = old_users[0]
        current_roles = jget(f"/realms/{REALM}/users/{legacy_user['id']}/role-mappings/realm")
        role_names = {role["name"] for role in current_roles}
        if STUDY_LEAD_ROLE not in role_names or ADMIN_ROLE in role_names:
            continue
        rename_candidates.append((old_username, new_username, legacy_user))

if rename_candidates:
    # Keycloak 26 protects usernames unless the realm's "Edit username"
    # setting is enabled. Enable it only for this migration, then restore the
    # original setting even if one of the user updates fails.
    realm_settings = jget(f"/realms/{REALM}")
    edit_username_was_enabled = bool(realm_settings.get("editUsernameAllowed"))
    if not edit_username_was_enabled:
        api("PUT", f"/realms/{REALM}", {**realm_settings, "editUsernameAllowed": True})
    try:
        for old_username, new_username, legacy_user in rename_candidates:
            step(f"rename sample user {old_username} -> {new_username}")
            api("PUT", f"/realms/{REALM}/users/{legacy_user['id']}", {
                **legacy_user,
                "username": new_username,
                "email": f"{new_username}@icph.local",
            })
    finally:
        if not edit_username_was_enabled:
            api("PUT", f"/realms/{REALM}", {**realm_settings, "editUsernameAllowed": False})

for username, password, first, last, role_name in USERS:
    step(f"user {username} -> {role_name}")
    api("POST", f"/realms/{REALM}/users", {
        "username": username, "email": f"{username}@icph.local", "emailVerified": True,
        "firstName": first, "lastName": last, "enabled": True,
        "credentials": [{"type": "password", "value": password, "temporary": False}],
    })
    uid = jget(f"/realms/{REALM}/users?username={urllib.parse.quote(username)}&exact=true")[0]["id"]
    if username in RESET_APP_USER_PASSWORDS:
        api("PUT", f"/realms/{REALM}/users/{uid}/reset-password", {
            "type": "password", "value": password, "temporary": False,
        })
    role = jget(f"/realms/{REALM}/roles/{role_name}")
    api("POST", f"/realms/{REALM}/users/{uid}/role-mappings/realm", [role])

print("\n=== ICPH Keycloak bootstrap complete ===", flush=True)
print(f"Keycloak console : {PUB}  ({KC_ADMIN} / {KC_ADMIN_PW})", flush=True)
print(f"Realm            : {REALM}  (issuer {PUB}/realms/{REALM})", flush=True)
for username, password, _first, _last, role_name in USERS:
    print(f"App user         : {username} / {password}  [{role_name}]", flush=True)
