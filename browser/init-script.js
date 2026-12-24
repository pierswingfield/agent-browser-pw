// Stock Firefox only: make navigator.languages match the Accept-Language header. server.py fills in the list.
(() => {
  const define = (name, get) => {
    try { Object.defineProperty(Navigator.prototype, name, { get, configurable: true }); } catch (_) {}
  };
  define('languages', () => __LANGUAGES__);
  if (navigator.webdriver === true) define('webdriver', () => false);
})();
