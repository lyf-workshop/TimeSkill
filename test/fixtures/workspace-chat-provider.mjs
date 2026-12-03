import {once} from 'node:events';
import {createServer} from 'node:http';

export async function startChatProvider(respond) {
  const requests = [];
  const server = createServer(async (req,res) => {
    try {
      const bytes = [];
      for await (const chunk of req) bytes.push(chunk);
      const payload = JSON.parse(Buffer.concat(bytes).toString('utf8'));
      requests.push({path:req.url, authorization:req.headers.authorization, payload});
      const intent = await respond(payload,requests.length);
      const message = {role:'assistant',content:typeof intent === 'string' ? intent : JSON.stringify(intent)};
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({
        id:'fixture-chat-'+requests.length, object:'chat.completion', created:1700000000, model:payload.model,
        choices:[{index:0, message, finish_reason:'stop'}],
        usage:{prompt_tokens:5,completion_tokens:5,total_tokens:10},
      }));
    } catch {
      res.writeHead(503,{'Content-Type':'application/json'});
      res.end(JSON.stringify({error:{message:'synthetic provider failure'}}));
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {
    env:{AGENT_MODEL:'qa-chat-model',AGENT_MODEL_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1',AGENT_MODEL_API_KEY:'qa-model-key'},
    requests, close:() => new Promise(resolve => server.close(resolve)),
  };
}
