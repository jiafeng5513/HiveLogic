// Entirely local. Split the byte stream, including the middle of a UTF-8 character.
module.exports = async (url, init) => {
  if (!/^https:\/\/(api\.moonshot\.cn\/v1|api\.deepseek\.com|api\.kimi\.com\/coding\/v1)\/(models|chat\/completions)$/.test(url)) throw Error('origin')
  if (url.endsWith('/models')) return Response.json({ data:[{id:'test-model'}] })
  const { messages, tools } = JSON.parse(init.body)
  const delta = (part, finish_reason = null) => JSON.stringify({choices:[{delta:part,finish_reason}]})
  const events = tools ? [
    delta({ tool_calls:[{ index:0, id:'mock', type:'function', function:{ name:'connection_', arguments:'{' } }] }),
    delta({ tool_calls:[{ index:0, function:{ name:'check', arguments:'}' } }] }, 'tool_calls')
  ] : [delta({content:messages.at(-1).role === 'tool' ? messages.at(-1).content : '你好'}), delta({},'stop')]
  events.push(JSON.stringify({choices:[],usage:{prompt_tokens:10,completion_tokens:3}}),'[DONE]')
  const data = new TextEncoder().encode(events.map(x => 'data: ' + x + '\r\n\r\n').join(''))
  return new Response(new ReadableStream({ start(c) {
    for (let i=0;i<data.length;i+=2) c.enqueue(data.slice(i,i+2))
    c.close()
  }}))
}
