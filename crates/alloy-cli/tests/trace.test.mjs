import assert from 'node:assert/strict'
import test from 'node:test'
import { trace } from '../src/trace.mjs'

test('both directions preserve evidence and distinct paths to shared consumers', () => {
  const edges = [
    ['ink','Button','uses'], ['Button','Wrapper','renders'], ['Button','Home','renders'],
    ['Wrapper','Home','renders'], ['Home','/','route'],
  ].map(([from,to,type],start) => ({from,to,type,source:{file:'app.tsx',start},evidence:'confirmed'}))
  const graph = {edges}
  const result = trace(graph,'ink','forward')
  assert.deepEqual(result.consumers.sort(), ['/','Button','Home','Wrapper'])
  assert.deepEqual(result.paths, [[0,1,3,4],[0,2,4]])
  assert.deepEqual(result.edges,edges)
  assert.deepEqual(trace(graph,'/','reverse').paths, [[4,2,0],[4,3,1,0]])
})

test('cycles terminate without hiding complete siblings or unresolved dependencies', () => {
  const edges = [
    {from:'a',to:'b'}, {from:'b',to:'a'}, {from:'b',to:'page'},
  ]
  const graph = {edges, incomplete:[{node:'b',reason:'dynamic style'},{node:'other',reason:'missing'}]}
  const result = trace(graph,'a','forward')
  assert.deepEqual(result.cycles,[[0,1]])
  assert.deepEqual(result.paths,[[0,2]])
  assert.deepEqual(result.incomplete,[graph.incomplete[0]])
  assert.deepEqual(trace(graph,'unknown','reverse').paths,[])
  assert.match(trace(graph,'unknown','reverse').incomplete[0].reason,/unknown/)
})
