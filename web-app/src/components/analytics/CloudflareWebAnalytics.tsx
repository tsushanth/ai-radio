/**
 * Cloudflare Web Analytics (RUM) beacon for audexa.app. audexa.app is DNS-only on Cloudflare (served straight from Fly), so Cloudflare
 * cannot inject the beacon itself; it has to be in the page. Rendered only by the public pages (home, about, sign-in, live, /es /pt /de),
 * the same pages that carry the Gaugemint tag, and never by the root layout, the signed-in app (PostHog runs there), shared Ask links or
 * admin. It is a plain server-rendered script tag, so it is in the HTML that curl sees. Adds to Gaugemint and PostHog, replaces nothing.
 * The token is public (it is in every page Cloudflare serves).
 */
export const CF_BEACON_TOKEN = '89bf80df639a40ff94f87eaf30ce7b13'; // gitleaks:allow (public beacon token)

export function CloudflareWebAnalytics() {
  return (
    <script
      defer
      src="https://static.cloudflareinsights.com/beacon.min.js"
      data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN })}
    />
  );
}
