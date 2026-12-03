const publicSite = 'https://timeagent-5d32wd2jis1.qoder.zone/';

export function projectResource(path) {
  return document.querySelector('meta[name=timeagent-access]')?.content === 'temporary'
    ? new URL(path, publicSite).href
    : path;
}
