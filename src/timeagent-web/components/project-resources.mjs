export const projectRepository = 'https://github.com/lyf-workshop/TimeSkill';

export function projectResource(path) {
  if (document.querySelector('meta[name=timeagent-access]')?.content !== 'temporary') return path;
  if (path === './source/index.html') return projectRepository;
  if (path.startsWith('./downloads/')) return projectRepository + '/releases/latest/download/' + path.slice('./downloads/'.length);
  return path;
}
