# Deployment and Submission

## Live deployment (AWS, December 25, 2026)

- Application: https://13.232.255.233/
- Streamable HTTP MCP: https://13.232.255.233/mcp (requires bearer token)
- Health check: https://13.232.255.233/api/health
- Source: https://github.com/MallaBalaRaju/Twiggy-Genie
- Initial deployed application commit: 0ebd08936a668d810383024f141c5e8976677f97

All orders and payments are simulated. The deployment uses one Mumbai EC2 t3.small instance, Standard CPU credit mode, 20 GB encrypted gp3 EBS storage, and one static public IPv4 address. No autoscaling, NAT gateway, load balancer, or Kubernetes cluster is required.

## Production architecture and persistence

Nginx terminates HTTPS and proxies to the Node.js service bound to loopback port 3000. SSE response buffering is disabled. Systemd runs the application and starts it on boot. SQLite uses WAL and idempotent dataset seeding; the database is stored at `/var/lib/twiggy/twiggy.db` on EBS, preserving data on application restarts and instance stop/start. Termination can delete the root volume, so do not terminate the instance during evaluation.

The Groq API key and JWT signing secret are protected server-side environment settings, never included in the public repository. No AWS credentials are required by the application. TLS uses a short-lived Let's Encrypt IP certificate; the twice-daily renewal timer and Nginx reload hook are enabled. The certificate renewal dry run succeeded on December 25, 2026. Periodically check actual certificate expiry and renewals. Keep the instance and public IP available through January 31, 2027.

## Verification

- Public HTTPS homepage and health endpoint: passed; 120 restaurants, 3,000 dishes.
- Live MCP smoke: all 10 tools passed, including explicit confirmation and rejection of reused confirmation.
- Browser sandbox: actual Groq chat returned matching restaurant cards; sanitized Eval Trace showed successful search.
- Restart persistence: a cancelled simulated test order remained accessible after service restart.
- Preserved M6 local evaluation: 40/40 intents passed with zero measured constraint violations. The subsequent UI regression suite passed 63/63 tests; typecheck and build passed. Responsive card checks at ten widths (320–1440 CSS px) and menu, cart and Explore checks at six widths found no horizontal page overflow.

Reproduce the non-LLM endpoint and MCP checks:

```bash
curl -fsS https://13.232.255.233/api/health
npm run smoke:mcp -- https://13.232.255.233
```

## Maintenance

On the authorized server, check service state, recent application logs, renewal schedule, and certificate status:

```bash
sudo systemctl status twiggy nginx
sudo journalctl -u twiggy -n 50 --no-pager
sudo systemctl list-timers twiggy-cert-renew.timer
sudo /opt/twiggy-certbot/bin/certbot certificates
```

Monitor AWS Free Plan credits and certificate expiry. Avoid unnecessary Groq requests because local and deployed applications share provider quota. Never paste or commit credentials. Keep the public URL unchanged during evaluation.

## Submission description

Twiggy Genie is a simulated AI food-ordering agent for 120 restaurants and 3,000 dishes, with Streamable HTTP MCP tools, streaming chat, and persistent cart/order state.
Backend guardrails enforce dietary, allergen and budget constraints, isolate prompt injection, and require explicit order confirmation; 40/40 local evals passed with zero measured constraint violations.
Public app: https://13.232.255.233/ | GitHub: https://github.com/MallaBalaRaju/Twiggy-Genie
