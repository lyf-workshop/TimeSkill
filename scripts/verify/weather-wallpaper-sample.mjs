// Compare a settled home screen in the same browser and viewport. Diagnostic only.
export async function sampleWallpaper(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const session = await page.context().newCDPSession(page);
  const timeline = [];
  session.on('Tracing.dataCollected', ({value}) => {
    for (const event of value) {
      if (['wallpaper-sample-start','wallpaper-sample-end','Layout','Paint'].includes(event.name)) timeline.push(event);
    }
  });
  try {
    await session.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing',transferMode:'ReportEvents'});
    const frames = await page.evaluate(async () => {
      const host = document.querySelector('.daybook-landscape');
      const lead = host.closest('.daybook-lead');
      const layers = [...new Set([...lead.querySelectorAll('.study-scene,.wx-scene')]
        .flatMap(scene=>scene.getAnimations({subtree:true}).filter(a=>a.playState==='running').map(a=>a.effect.target)))];
      const styles = () => layers.map(node=>getComputedStyle(node));
      const names = styles().map(style=>({name:style.animationName,duration:style.animationDuration,direction:style.animationDirection}));
      const gaps = [], samples = [];
      let begin,previous;
      performance.mark('wallpaper-sample-start');
      await new Promise(done => {
        function tick(time) {
          begin ??= time;
          if (previous !== undefined) gaps.push(time-previous);
          previous = time;
          if (samples.length <= (time-begin)/500) samples.push(styles().map(style => {
            const transform = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
            return [transform.e,transform.f].map(value=>Number(value.toFixed(2)));
          }));
          if (time-begin < 3000) requestAnimationFrame(tick);
          else done();
        }
        requestAnimationFrame(tick);
      });
      performance.mark('wallpaper-sample-end');
      gaps.sort((a,b)=>a-b);
      return {implementation:'study-and-weather',names,frameCount:gaps.length+1,
        medianMs:Number(gaps[Math.floor(gaps.length/2)].toFixed(2)),p95Ms:Number(gaps[Math.floor(gaps.length*.95)].toFixed(2)),
        translations:samples};
    });
    const complete = new Promise(resolve=>session.once('Tracing.tracingComplete',resolve));
    await session.send('Tracing.end');
    await complete;
    const start = timeline.find(event=>event.name === 'wallpaper-sample-start');
    const end = timeline.find(event=>event.name === 'wallpaper-sample-end');
    if (!start || !end) throw new Error('浏览器未记录动画采样区间');
    const main = timeline.filter(e=>e.ph === 'X' && e.pid === start.pid && e.tid === start.tid && e.ts >= start.ts && e.ts < end.ts);
    return {...frames,layoutEvents:main.filter(e=>e.name==='Layout').length,paintEvents:main.filter(e=>e.name==='Paint').length};
  } finally { await session.detach(); }
}
