# Project instructions: Maria's private legal-practice demo

## Актуальные проектные скиллы

- Дизайн, UX/UI и доступность: `.github/skills/design-skill-gr/SKILL.md` (v1.0.1).
- Zero-Trust, ПДн и паритет JS ⇄ PHP: `.github/skills/zero-trust-parity/SKILL.md` (v2.0.2).
- Файлы `references/` и `templates/` этого скилла бери только из `.github/skills/zero-trust-parity/zero-trust-parity-v2.0.2/`; одноимённые файлы уровнем выше устарели.
- Используй только эти версии; ссылки на устаревшие редакции скиллов не являются источником требований.

## Project identity and prototype status

- Maria is a fictional educational character. Do not invent a surname, qualifications, tax identifiers, clients, real legal services, or contracts. Personal credentials do not exist and will not be provided after a contract.
- Clearly identify the site as an educational demo. The public GitHub Pages version does not submit or persist form data.
- The main page action is “Посмотреть демо-форму”; there is no real intake, contract, payment, or legal service.

## Source of truth and architecture

- Follow `structure.md` for the page sequence, copy, visual profile, calculator model, privacy boundaries, and demo behavior.
- `data/app.json` is the canonical public configuration for demo mode, calculator prices, limits, and allowed values. Do not add fallback prices or limits in formulas.
- `js/domain/` contains pure calculation logic only: no browser APIs, DOM, storage, network, or UI concerns. Money is integer kopecks, rounded deterministically half-up to the nearest 100 RUB as specified in `structure.md`.
- The `send.php` target is an educational Zero-Trust reference implementation following Z1–Z21, exercised only with isolated sandbox tests. Do not describe the current handler as compliant or deploy it until it has been brought to that standard and the tests pass.
- The web client in `mode: "demo"` must keep the form local: no network request containing form data, no fabricated order or success claim. Demo behavior comes from `data/app.json`, never from `.github.io` hostname detection. Any live request requires an explicit live configuration and HTTPS.
- Fonts are the system stacks in `styles.css` (Georgia, system-ui, monospace). The project has no font files: do not add them or change fonts without the owner's approval. No Google Fonts, CDN or other external font hosts.

## Privacy and form behavior

- `localStorage` may contain only `docType`, `disputeCategory`, `workFormat`, and `urgency`; never store personal or case information.
- The short situation description is optional and limited to 500 characters.
- The checkbox acknowledges the demo mode; it is not consent to process personal data. It is unchecked by default and gates only the local demo check.
- Copy and Telegram / WhatsApp actions remain disabled at all times.
- Do not collect, persist, or send real personal data from the public demo.

## Assets and validation

- Use only the existing local assets in `images/`: `hero-maria.jpg`, `about-maria-work.jpg`, `dossier-flatlay.jpg`, `court-preparation.jpg`, and `og-cover.jpg`. Do not add external image URLs or generated placeholders.
- Do not run scripts, tests, PHP, browser automation, screenshots, or servers unless the user explicitly authorizes them for the current request.
- Work on one stage per request. Stop after the requested stage and report changed files.

## Правила работы с владельцем проекта

- Ничего не менять без явного «да». Объяснять простыми словами, по одному шагу.
- Правки существующих файлов — одноразовым `patch_*.mjs`: проверяет ключи, не применяется дважды, сохраняет LF/CRLF. Тест должен краснеть на старом коде или на намеренной поломке.
- Перед коммитом показать `git diff`. `git push` только после согласия.
- Заметные изменения вида показывать картинками «было и стало»; у владельца Georgia, она шире замещающих шрифтов.
- Полная проверка: `npm test` (нужны Node и PHP). Тесты лежат в `scripts/`.
