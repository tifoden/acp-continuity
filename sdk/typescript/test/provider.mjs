import { Provider, serve } from '../dist/index.js';

const id = 'org.example.lookup.v1';
const provider = new Provider({
  name: 'Node fixture',
  skills: [{
    id, description: 'Return a string query as value',
    validateInput: input => typeof input.query === 'string',
    handler: ({query}) => ({value:query}),
  }],
  credentials: [
    {token:process.env.ACP_TEST_TOKEN, principal:'alice', skills:[id]},
    {token:process.env.ACP_TEST_OTHER_TOKEN, principal:'bob', skills:[id]},
  ],
});

const server = await serve(provider);
console.log(server.origin);
const stop = () => server.close().then(() => process.exit(0));
process.once('SIGTERM', stop);
process.stdin.once('end', stop);
process.stdin.resume();
