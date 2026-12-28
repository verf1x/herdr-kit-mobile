import examples from "../tests/protocol-examples.json" with {type:"json"};
const [legacy, current] = examples;
const {hello, send, sync} = current;
const id = send.command;
const second = {...send,command:id+"2"};
const event = seq => ({ev:"chats",seq});
const replay = (position,...events) => ({position,events:events.map(event),snapshot:null});
const status = result => ({command:id,result});
const start = [hello,sync,send,second,send,{flush:true}];
const sent = ["sync 0","ack 3","send "+id];
const reconnect = [...start,hello,replay(5,4,5)];
const resumed = [...sent,"sync 3","apply 4","apply 5","ack 5","query "+id];

export default [
  [start,sent],
  [[hello,sync,send,send,{flush:true},send,status("accepted"),{flush:true}],[...sent,"accepted"]],
  [[legacy.hello,legacy.send],["legacy","send legacy"]],
  [[{...hello,protocol:3},send],["unsupported"]],
  [[...start,legacy.hello,hello,sync,status("missing")],
    [...sent,"legacy","sync 3","ack 3","query "+id,"hold"]],
  [[...reconnect,status("accepted"),{flush:true}], [...resumed,"accepted","send "+second.command]],
  [[...reconnect,status("missing")],[...resumed,"send "+id]],
  [[...reconnect,status("unknown"),status("missing"),{flush:true}],[...resumed,"hold","hold"]],
  [[...reconnect,status("error")],[...resumed,"error"]],
  [[...reconnect,{command:second.command,result:"accepted"}, {flush:true}],resumed],
  [[...start,{restart:true},hello,sync,status("missing")],
    [...sent,"sync 0","ack 3","query "+id,"error"]],
  [[hello,sync,event(3),event(4),event(6),hello,replay(6,5,6)],
    ["sync 0","ack 3","apply 4","ack 4","close","sync 4","apply 5","apply 6","ack 6"]],
  [[hello,sync,hello,replay(6,4,6),hello,{...sync,position:9},event(10)],
    ["sync 0","ack 3","sync 3","close","sync 3","ack 9","apply 10","ack 10"]],
  [[hello,replay(2,1)],["sync 0","close"]],
  [[hello,{...sync,position:-1}],["sync 0","close"]]
];
