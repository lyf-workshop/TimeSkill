import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

// A one-commit release mirror served through Git's read-only "dumb HTTP" protocol.
// Use ordinary loose Git objects so static hosts can serve it without Git or CGI.
export function sourceMirror(entries) {
  const assets = new Map(),
    files = [],
    root = new Map();
  function object(kind, bytes) {
    const raw = Buffer.concat([Buffer.from(kind + ' ' + bytes.length + '\0'), bytes]);
    const id = createHash('sha1').update(raw).digest('hex');
    const key = 'source.git/objects/' + id.slice(0, 2) + '/' + id.slice(2);
    if (!assets.has(key)) assets.set(key, deflateSync(raw));
    return id;
  }
  for (const [path, bytes] of entries) {
    const parts = path.split('/');
    let dir = root;
    for (const name of parts.slice(0, -1)) {
      if (!dir.has(name)) dir.set(name, new Map());
      dir = dir.get(name);
    }
    const id = object('blob', bytes);
    dir.set(parts.at(-1), id);
    files.push({ path, id, size: bytes.length });
  }
  function tree(dir) {
    const entries = [...dir]
      .map(([name, item]) => {
        const folder = item instanceof Map;
        return {
          order: Buffer.from(name + (folder ? '/' : '')),
          header: Buffer.from((folder ? '40000 ' : '100644 ') + name + '\0'),
          id: folder ? tree(item) : item,
        };
      })
      .sort((a, b) => Buffer.compare(a.order, b.order));
    return object('tree', Buffer.concat(entries.flatMap(({ header, id }) => [header, Buffer.from(id, 'hex')])));
  }
  const evidence = entries.find(([path]) => path === 'src/timeagent-web/evidence/agent.json');
  const epoch = evidence ? Math.floor(Date.parse(JSON.parse(evidence[1]).executedAt) / 1000) : 0;
  const signature = 'TimeAgent <release@timeagent.invalid> ' + epoch + ' +0000';
  const commit = object(
    'commit',
    Buffer.from(
      'tree ' + tree(root) + '\nauthor ' + signature + '\ncommitter ' + signature + '\n\nTimeAgent release snapshot\n',
    ),
  );
  assets.set('source.git/HEAD', Buffer.from('ref: refs/heads/main\n'));
  assets.set('source.git/refs/heads/main', Buffer.from(commit + '\n'));
  assets.set('source.git/info/refs', Buffer.from(commit + '\trefs/heads/main\n'));
  assets.set('source.git/objects/info/packs', Buffer.from('\n'));
  assets.set('source/tree.json', Buffer.from(JSON.stringify({ commit, files })));
  return assets;
}
