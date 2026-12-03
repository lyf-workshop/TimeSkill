function visualRows(parts) {
  const rows = [];
  for (const item of [...parts].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const current = rows.at(-1);
    if (current && Math.abs(current.y - item.y) <= Math.max(2, Math.min(item.height, current.height) * 0.3)) {
      current.parts.push(item);
    } else rows.push({ y: item.y, height: item.height, parts: [item] });
  }
  return rows.map(row => {
    const cells = [];
    for (const item of row.parts.sort((a, b) => a.x - b.x)) {
      const prev = cells.at(-1);
      const gap = prev ? item.x - prev.right : Infinity;
      const columnGap = Math.max(11, row.height * 1.3);
      if (!prev || gap > columnGap) cells.push({ x: item.x, right: item.x + item.width, text: item.text });
      else {
        if (gap > Math.max(1.4, row.height * 0.12) && !/\s$/.test(prev.text) && !/^\s/.test(item.text)) prev.text += ' ';
        prev.text += item.text;
        prev.right = Math.max(prev.right, item.x + item.width);
      }
    }
    return { y: row.y, parts: row.parts, cells: cells.filter(cell => cell.text.trim()) };
  }).filter(row => row.cells.length);
}

export function textOf(rows) {
  return rows.map(row => row.cells.map(cell => cell.text.trim()).join('\t')).join('\n');
}

export function pdfRows(items) {
  return visualRows(items.flatMap(item => item.str?.trim() && Array.isArray(item.transform) ? [{
    x: item.transform[4], y: -item.transform[5],
    width: Math.abs(item.width), height: Math.max(Math.abs(item.height), 4), text: item.str,
  }] : []));
}

export function tsvRows(tsv) {
  const words = (tsv || '').split('\n').flatMap(line => {
    const cells = line.split('\t');
    if (cells[0] !== '5' || !cells[11]?.trim()) return [];
    const [x, top, width, height] = cells.slice(6, 10).map(Number);
    if (![x, top, width, height].every(Number.isFinite)) return [];
    return [{ x, y: top + height / 2, width, height, text: cells.slice(11).join(' ') }];
  });
  return visualRows(words);
}
