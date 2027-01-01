export function supportLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password &&
        url.hostname.includes(".") && !/^[0-9.]+$/.test(url.hostname) && !/(^|\.)(localhost|local|test|invalid|example\.(com|net|org))\.?$/i.test(url.hostname)) return url.href;
    if (url.protocol === "mailto:" && !url.search && !url.hash &&
        /^[A-Za-z0-9.!#$&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(url.pathname) &&
        !/@(?:[a-z0-9.-]+\.)?example\.(com|net|org)$/i.test(url.pathname)) return url.href;
  } catch {
    // Unconfigured or invalid targets are not exposed.
  }
  return null;
}
