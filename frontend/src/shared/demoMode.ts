/** The portfolio demo build (VITE_DEMO=1): the backend runs in the browser, see src/demo. */
export const DEMO = import.meta.env.VITE_DEMO === '1';

/** Where the apps are served from: "/" normally, "/Ride-Sharing/" on GitHub Pages. Always ends with "/". */
export const BASE = import.meta.env.BASE_URL;

/** A path inside the site, e.g. appUrl('driver/') → "/driver/" (or "/Ride-Sharing/driver/"). */
export const appUrl = (path = '') => BASE + path.replace(/^\//, '');

/** The page's path without the base, e.g. "/driver/". */
export const appPath = () => '/' + location.pathname.slice(BASE.length).replace(/^\//, '');

export const SOURCE_URL = 'https://github.com/chetancdhri/ride-sharing';
