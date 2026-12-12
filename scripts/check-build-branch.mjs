// The production configuration names the real D1. Do not build an upload from it for a PR.
if (process.env.WORKERS_CI && process.env.WORKERS_CI_BRANCH !== "main") {
  console.error("Production bindings may only be built from main. Disable Cloudflare preview triggers for this repository.");
  process.exitCode = 1;
}
