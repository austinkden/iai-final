import { test as base, expect } from '@playwright/test';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const ALLOWED_PROTOCOLS = new Set(['data:', 'blob:', 'about:']);

export async function installDeterministicClock(page, isoTime = '2026-06-01T12:00:00Z') {
  await page.clock.install({ time: new Date(isoTime) });
}

export const test = base.extend({
  allowConsoleErrors: [false, { option: true }],
  allowPageErrors: [false, { option: true }],
  allowFailedResponses: [false, { option: true }],
  allowExternalHosts: [[], { option: true }],

  page: async (
    { page, allowConsoleErrors, allowPageErrors, allowFailedResponses, allowExternalHosts },
    use
  ) => {
    const consoleErrors = [];
    const pageErrors = [];
    const failedResponses = [];
    const externalRequests = [];
    const allowedHostsSet = new Set(allowExternalHosts);

    await page.addInitScript(() => {
      window.__soarUnhandledRejections = [];
      window.addEventListener('unhandledrejection', (event) => {
        const reason = event.reason;
        const message =
          reason instanceof Error
            ? reason.stack || reason.message
            : typeof reason === 'string'
              ? reason
              : JSON.stringify(reason);
        window.__soarUnhandledRejections.push(message || 'Unhandled promise rejection');
      });
    });

    const onConsole = (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    };

    const onPageError = (err) => {
      pageErrors.push(err?.stack || err?.message || String(err));
    };

    const onResponse = (res) => {
      try {
        const url = new URL(res.url());
        if (LOCAL_HOSTS.has(url.hostname) && res.status() >= 400) {
          failedResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
        }
      } catch {
        // Ignore non-URL responses
      }
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('response', onResponse);

    // Register catch-all route BEFORE `use(page)` so per-test `page.route` handlers run first (LIFO).
    await page.route('**/*', async (route) => {
      const request = route.request();
      const rawUrl = request.url();
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        await route.continue();
        return;
      }

      if (ALLOWED_PROTOCOLS.has(parsed.protocol)) {
        await route.continue();
        return;
      }

      if (LOCAL_HOSTS.has(parsed.hostname) || allowedHostsSet.has(parsed.hostname)) {
        await route.continue();
        return;
      }

      externalRequests.push(`${request.method()} ${rawUrl}`);
      await route.abort('blockedbyclient');
    });

    let testBodyError = null;
    try {
      await use(page);
    } catch (err) {
      testBodyError = err;
    } finally {
      let unhandledRejections = [];
      if (!page.isClosed()) {
        try {
          unhandledRejections = await page.evaluate(
            () => window.__soarUnhandledRejections || []
          );
        } catch {
          // Ignore evaluation errors if page navigated away or crashed during teardown
        }
      }

      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);

      const failures = [];
      if (externalRequests.length > 0) {
        failures.push(`Disallowed external requests (${externalRequests.length}):\n  - ${externalRequests.join('\n  - ')}`);
      }
      if (!allowFailedResponses && failedResponses.length > 0) {
        failures.push(`Same-origin HTTP >=400 responses (${failedResponses.length}):\n  - ${failedResponses.join('\n  - ')}`);
      }
      if (!allowPageErrors && pageErrors.length > 0) {
        failures.push(`Uncaught page errors (${pageErrors.length}):\n  - ${pageErrors.join('\n  - ')}`);
      }
      if (!allowPageErrors && unhandledRejections.length > 0) {
        failures.push(`Unhandled promise rejections (${unhandledRejections.length}):\n  - ${unhandledRejections.join('\n  - ')}`);
      }
      if (!allowConsoleErrors && consoleErrors.length > 0) {
        failures.push(`Console errors (${consoleErrors.length}):\n  - ${consoleErrors.join('\n  - ')}`);
      }

      if (failures.length > 0 && !testBodyError) {
        throw new Error(`Zero-Error / Self-Containment Gate Failed:\n${failures.join('\n')}`);
      }
      if (testBodyError) {
        if (failures.length > 0) {
          testBodyError.message = `${testBodyError.message}\n\n[Additional Gate Diagnostics]\n${failures.join('\n')}`;
        }
        throw testBodyError;
      }
    }
  },
});

export { expect };
