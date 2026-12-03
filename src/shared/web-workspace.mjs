// Public examples and the user's browser calendar must never share an import or reset target.
export function webWorkspace(search, personalSite) {
  const choice = new URLSearchParams(search).get('workspace');
  const browser = choice === 'browser';
  return {
    browser,
    personal: personalSite && !browser && choice !== 'demo',
    query: browser ? '?workspace=browser' : choice === 'demo' ? '?workspace=demo' : '',
    storage: browser ? 'timeagent.browser-calendar.v1' : 'timeagent.sandbox.v1',
  };
}

export function isLocalWorkbenchAddress(url) {
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function workbenchBookmark(value) {
  let url;
  try {
    const address = value.trim();
    if (!/^https?:\/\//i.test(address) || /[\\\s]/.test(address))
      throw new Error();
    url = new URL(address);
  } catch {
    throw new Error('请输入完整的工作台网址，包含 https:// 或本机的 http://。');
  }
  if (url.protocol !== 'https:' && !isLocalWorkbenchAddress(url))
    throw new Error('请使用 HTTPS 网址，或本机的 HTTP 回环地址。');
  if (url.username || url.password || url.href.split('#', 1)[0].includes('?') || !['', '#home', '#calendar'].includes(url.hash))
    throw new Error('请复制工作台打开后的普通首页地址，移除登录信息、查询参数和一次性授权票据。');
  url.hash = 'home';
  return url.href;
}
