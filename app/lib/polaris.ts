/**
 * Polaris web components version for the admin UI.
 *
 * @shopify/shopify-app-react-router 4 defaults to Polaris 2 (the new "Admin
 * Next" look). This app is built and tested on Polaris 1, so it pins 1.x here.
 * The same URL must go to both <AppProvider polarisUrl> (script tag) and
 * shopifyApp({ polarisUrl }) (preload header) so they match.
 * To move to Polaris 2, change this to ".../polaris-2.js" and recheck every
 * admin page (and @shopify/polaris-types).
 */
export const POLARIS_URL = "https://cdn.shopify.com/shopifycloud/polaris-1.js";
