#!/usr/bin/env python3
"""
Configure and test SMTP settings on Keycloak `sannalms` realm via SSH + Admin API.

Usage (via env vars or CLI flags):
  py configure_keycloak_smtp.py \
    --host smtp.gmail.com \
    --port 587 \
    --user noreply@sannainnovations.com \
    --password "APP_PASSWORD" \
    --from-email noreply@sannainnovations.com \
    --from-name "Edulateral LMS" \
    --starttls
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import paramiko

SERVER_HOST = "195.35.21.204"
SERVER_USER = "root"
SERVER_PASS = os.getenv("SANNALMS_SSH_PASS", "FCx.xfQ9grQg7WdB")


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Configure Keycloak realm SMTP settings.")
    p.add_argument("--host", default=os.getenv("SMTP_HOST", ""), required=not os.getenv("SMTP_HOST"))
    p.add_argument("--port", default=os.getenv("SMTP_PORT", "587"))
    p.add_argument("--user", default=os.getenv("SMTP_USER", ""), required=not os.getenv("SMTP_USER"))
    p.add_argument("--password", default=os.getenv("SMTP_PASS", ""), required=not os.getenv("SMTP_PASS"))
    p.add_argument("--from-email", default=os.getenv("SMTP_FROM", ""))
    p.add_argument("--from-name", default=os.getenv("SMTP_FROM_NAME", "Edulateral LMS"))
    p.add_argument("--reply-to", default=os.getenv("SMTP_REPLY_TO", ""))
    p.add_argument("--ssl", action="store_true", help="Enable implicit SSL (port 465)")
    p.add_argument("--starttls", action="store_true", help="Enable STARTTLS (port 587)")
    p.add_argument("--realm", default="sannalms")
    p.add_argument("--kc-admin-user", default=os.getenv("KEYCLOAK_ADMIN", "admin"))
    p.add_argument("--kc-admin-pass", default=os.getenv("KEYCLOAK_ADMIN_PASSWORD", "SannaLMS_KC_2026!"))
    return p.parse_args()


def main() -> None:
    args = parse_args()
    from_email = args.from_email or args.user
    smtp_cfg = {
        "host": args.host,
        "port": str(args.port),
        "from": from_email,
        "fromDisplayName": args.from_name,
        "replyTo": args.reply_to or from_email,
        "auth": "true",
        "user": args.user,
        "password": args.password,
        "ssl": "true" if args.ssl else "false",
        "starttls": "true" if (args.starttls or (not args.ssl and str(args.port) == "587")) else "false",
    }

    remote_script = f"""python3 - <<'PY'
import json, urllib.request, urllib.parse

kc_base = "http://127.0.0.1:8180/auth"
tok_req = urllib.request.Request(
    f"{{kc_base}}/realms/master/protocol/openid-connect/token",
    data=urllib.parse.urlencode({{
        "grant_type": "password",
        "client_id": "admin-cli",
        "username": {json.dumps(args.kc_admin_user)},
        "password": {json.dumps(args.kc_admin_pass)},
    }}).encode(),
    headers={{"Content-Type": "application/x-www-form-urlencoded"}},
)
with urllib.request.urlopen(tok_req, timeout=10) as r:
    token = json.loads(r.read())["access_token"]

realm_url = f"{{kc_base}}/admin/realms/{args.realm}"
hdrs = {{"Authorization": f"Bearer {{token}}", "Content-Type": "application/json"}}
with urllib.request.urlopen(urllib.request.Request(realm_url, headers=hdrs), timeout=10) as r:
    realm = json.loads(r.read())

realm["smtpServer"] = {json.dumps(smtp_cfg)}
put_req = urllib.request.Request(realm_url, data=json.dumps(realm).encode(), headers=hdrs, method="PUT")
with urllib.request.urlopen(put_req, timeout=10) as r:
    print("REALM_PUT_STATUS:", r.status)

# Ensure admin user in master realm has an email address so testSMTPConnection can send a test email
try:
    users_url = f"{{kc_base}}/admin/realms/master/users?username={args.kc_admin_user}"
    with urllib.request.urlopen(urllib.request.Request(users_url, headers=hdrs), timeout=10) as r:
        adm_list = json.loads(r.read())
    if adm_list and not adm_list[0].get("email"):
        adm = adm_list[0]
        adm["email"] = {json.dumps(from_email)}
        adm["emailVerified"] = True
        adm_put = urllib.request.Request(
            f"{{kc_base}}/admin/realms/master/users/{{adm['id']}}",
            data=json.dumps(adm).encode(),
            headers=hdrs,
            method="PUT",
        )
        urllib.request.urlopen(adm_put, timeout=10).read()
except Exception:
    pass

test_req = urllib.request.Request(
    f"{{realm_url}}/testSMTPConnection",
    data=json.dumps({json.dumps(smtp_cfg)}).encode(),
    headers=hdrs,
    method="POST",
)
try:
    with urllib.request.urlopen(test_req, timeout=20) as r:
        print("SMTP_TEST_STATUS:", r.status)
except Exception as exc:
    body = exc.read().decode() if hasattr(exc, "read") else str(exc)
    print("SMTP_TEST_ERROR:", body)
    raise
PY"""

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(SERVER_HOST, username=SERVER_USER, password=SERVER_PASS, timeout=30)
    try:
        stdin, stdout, stderr = ssh.exec_command(remote_script, timeout=45)
        out = stdout.read().decode("utf-8", errors="replace").strip()
        err = stderr.read().decode("utf-8", errors="replace").strip()
        rc = stdout.channel.recv_exit_status()
        if out:
            print(out)
        if err:
            print(err, file=sys.stderr)
        sys.exit(rc)
    finally:
        ssh.close()


if __name__ == "__main__":
    main()
