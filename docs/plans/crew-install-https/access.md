# Connecting to a hosted Crew workspace

Use the [foreground hosted CLI](../crew-single-server/operator.md) or the [EC2 installer](operator.md) with dedicated hosted state. Keep desktop and internal API ports private. Choose one stable browser URL before first launch. Crew pins that origin for login, invitations, recovery links and live updates.

| Access | EC2 installer | SST `webAccess` | Browser URL example |
| --- | --- | --- | --- |
| [Private team](#tailscale-serve) | `--ingress external` | `private` | `https://crew.example-tailnet.ts.net` |
| [Public hostname through a tunnel](#cloudflare-tunnel) | `--ingress external` | `private` | `https://crew.example.com` |
| [Direct HTTPS](#native-https) | `--ingress native` | `native` | `https://crew.example.com:8443` |
| [Existing proxy](#existing-reverse-proxy) | `--ingress external` | `proxy` | `https://crew.example.com` |
| [Installer-managed Caddy configuration](#caddy) | `--ingress caddy` | `proxy` | `https://crew.example.com` |

The installer and SST take separate inputs. Set both if using SST. With manual provisioning, allow no inbound web traffic for a tunnel, TCP 8443 for direct installer HTTPS, or the ports your public proxy needs. Keep TCP 47415 closed to the network. The installer never changes DNS or creates a tunnel.

## Local preview

Use the foreground command with `--host 127.0.0.1 --port 47415 --origin http://127.0.0.1:47415` and a fresh, disposable data directory. HTTP browser access is limited to loopback origins. Start with a separate profile when moving to a shared URL.

## Tailscale Serve

Join the host to your tailnet and [enable HTTPS for Serve](https://tailscale.com/docs/features/tailscale-serve). Restrict access to the intended devices. On the host, run `tailscale serve --bg 47415` and check `tailscale serve status`. Set Crew's `--origin` to the exact HTTPS URL shown, without a trailing slash. Start Crew on its default loopback listener. Teammates need tailnet access and their own Crew accounts.

## Cloudflare Tunnel

Use a dedicated hostname on a domain managed through Cloudflare. [Create a named tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) and run its connector on the Crew host under a separate service identity. Keep the tunnel token outside Crew, agent environments and shell history. Publish the hostname to `http://127.0.0.1:47415` without a Host override. Set Crew's `--origin` to the public HTTPS URL. Cloudflare terminates browser TLS, so consider whether the team's data can travel via that service. The login page is public unless you add an access policy.

## Native HTTPS

Point DNS at the host. Use a currently valid certificate chain with the public hostname in its subject alternative names and a matching unencrypted PEM private key. The operator handles issuance and renewal. **Agents run as the Crew OS user and can read any key accessible to that account.** Use a dedicated certificate. Choose a separately managed tunnel or proxy if agents must never see the key.

For the EC2 installer, use `--ingress native --origin https://crew.example.com:8443`. After installation and before starting the service, stage the files on the host from a private operator directory.

```sh
sudo install -d -o root -g crew -m 0750 /etc/minucrew/tls
sudo install -o root -g crew -m 0640 fullchain.pem /etc/minucrew/tls/fullchain.pem
sudo install -o root -g crew -m 0640 privkey.pem /etc/minucrew/tls/privkey.pem
```

The service binds all IPv4 interfaces on 8443 so it can run without elevated port privileges. The launcher checks the files and permissions. The application verifies the key, hostname and leaf validity before opening workspace state. The health probe also verifies the chain against Node's trust store. Renew both files together, drain running work and restart Crew to load the new pair. Keep keys out of install bundles, repositories and Crew data backups.

For a foreground launch, replace the origin and listener flags in the [source command](../crew-single-server/operator.md#source-checkout-launch) with the following flags, using files readable by the dedicated service user.

```sh
--origin https://crew.example.com:8443 --host 0.0.0.0 --port 8443 \
  --tls-cert /etc/minucrew/tls/fullchain.pem --tls-key /etc/minucrew/tls/privkey.pem
```

## Existing reverse proxy

Terminate HTTPS at the proxy on the same host. Route the approved hostname to `http://127.0.0.1:47415`. Preserve the public Host, browser Origin, cookies and request bodies. Disable caching and response buffering for event streams and allow long-lived connections. Keep invitation URLs, setup links, headers and private content out of logs. Crew checks the Host directly. A forwarded-host header alone is insufficient.

## Caddy

Choose `--ingress caddy` on a dedicated host. Point DNS at the host and allow TCP 80 and 443. Mask `caddy.service` while installing the package to prevent an early start. The installer writes `/etc/minucrew/Caddyfile` and a systemd override for that service. This takes over its active configuration. If Caddy already serves other sites, use the existing proxy option instead.

After activating Crew, run `sudo systemctl unmask caddy.service` and `sudo systemctl enable --now caddy.service`. Verify certificate issuance. The supplied proxy configuration preserves the public hostname and flushes live updates immediately.

## Verify access

1. Check [local diagnostics](../crew-operations/operator.md). Check the public URL independently from an intended client device. Confirm the browser trusts the certificate and login uses HTTPS.
2. Complete [owner setup](operator.md#first-owner-teammates-and-recovery) privately. Open an invitation in a separate browser profile and sign in as a teammate.
3. Send a message and upload an attachment. Check live delivery, then disconnect and reconnect one browser and confirm it catches up. Revoke the teammate's access and check that history, attachments and further live messages are inaccessible.
4. Verify connector or proxy startup after a reboot. Check that the private listener remains unreachable from other machines and that request logs contain no access proofs.
