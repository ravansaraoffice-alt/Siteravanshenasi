# Project structure

This repository currently hosts several independent prototypes. Keep their public identities, pages, assets, data, and future domains separate.

## Products

- **Yar Man** — AI assistant for end users. Current entry page: `yar-man.html`. Keep its existing working URL and app behavior stable.
- **Beauty salon system** — salon booking and management product. Existing prototype pages include `beauty-assistant-demo.html`, `beauty-assistant-v2.html`, and `beauty-assistant-admin-v2.html`. Treat this as a separate product, not part of Yar Man.
- **Hediye Psychology Clinic** — separate clinic website project. Do not merge its content, branding, customer information, or workflows into Yar Man or the salon system.

## Architecture principles

1. Preserve existing live URLs while prototypes are being developed; do not rename or move working files without a migration plan.
2. Keep each product's branding, page content, assets, data storage, and configuration independent.
3. Shared hosting is acceptable while traffic and operational needs are small. A shared repository or hosting provider does not mean the products share one brand or user database.
4. Use the existing free GitHub Pages hosting for now. Do not purchase hosting or domains until there is a clear business need.
5. When a product is ready for public launch, give it its own short domain and route that domain to its own entry page. Check registration and renewal prices before purchasing.
6. If shared code or services are introduced later, isolate them behind clearly defined interfaces and never mix customer data between products.
7. Make changes incrementally and test each product independently. Protect the currently working Yar Man experience.

## Future deployment layout

- Yar Man: its own domain and app entry point.
- Beauty salon system: its own domain and booking/admin entry points.
- Hediye Psychology Clinic: its own domain and clinic website.

This is a planning document only. It does not change any live page, URL, Worker, domain, or user data.
