# Notes for AI coding assistants

- Follow `STYLE.md` for all code you write or change. It applies Google's style guides to
  this repository. Run `pnpm lint` and fix what it reports before you commit.
- Styles use only the CSS variables in `apps/web/src/styles/_tokens.scss`. Never add a raw
  colour, font or size to a component.
- Name things in full words. A reviewer who has never seen the code should understand every
  class, variable and function name.
- Keep secrets out of the repository; it is public.
