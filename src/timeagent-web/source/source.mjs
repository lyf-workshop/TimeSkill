import '../subpage-theme.mjs';
const byId = (id) => document.getElementById(id);
const root = new URL('../source.git/', location.href);
byId('clone').value = 'git clone ' + root.href + ' timeagent';
byId('clone').addEventListener('click', (e) => e.target.select());
try {
  const response = await fetch('./tree.json');
  if (!response.ok) throw Error('源码清单加载失败。');
  const { commit, files } = await response.json();
  byId('revision').textContent = 'main · ' + commit.slice(0, 12);
  function list() {
    const query = byId('query').value.trim().toLowerCase();
    const hits = files.filter((f) => f.path.toLowerCase().includes(query));
    byId('summary').textContent = hits.length + ' 个文件';
    byId('files').replaceChildren(
      ...hits.map((f) => {
        const li = document.createElement('li'),
          a = document.createElement('a');
        a.textContent = f.path;
        a.href = '?file=' + encodeURIComponent(f.path);
        li.append(a);
        return li;
      }),
    );
  }
  const url = new URL(location.href);
  const requested = url.searchParams.get('file');
  let selected = files.find((f) => f.path === requested);
  if (requested && !selected) {
    const split = requested.lastIndexOf('/');
    const directory = requested.slice(0, split + 1);
    const filename = requested.slice(split + 1);
    const matches = files.filter((f) => f.path.startsWith(directory) && f.path.endsWith('/' + filename));
    if (matches.length === 1) {
      selected = matches[0];
      url.searchParams.set('file', selected.path);
      history.replaceState(null, '', url);
    } else {
      byId('query').value = directory;
    }
  }
  if (selected) {
    byId('filename').textContent = selected.path;
    byId('viewer').hidden = false;
    if (/\.(webp|pdf|png|jpe?g|mp4)$/i.test(selected.path)) byId('code').textContent = '此二进制文件可在源码 ZIP 中下载。';
    else {
      const object = await fetch(new URL('objects/' + selected.id.slice(0, 2) + '/' + selected.id.slice(2), root));
      if (!object.ok) throw Error('读取 Git 对象失败。');
      const bytes = new Uint8Array(
        await new Response(object.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
      );
      byId('code').textContent = new TextDecoder().decode(bytes.subarray(bytes.indexOf(0) + 1));
    }
    document.querySelector('section').insertBefore(byId('viewer'), byId('summary'));
  }
  byId('query').addEventListener('input', list);
  list();
} catch (e) {
  byId('summary').textContent = e.message;
}
