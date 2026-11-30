// Local PeerJS broker for testing online play without internet: node tools/peer-server.cjs [port]
const { PeerServer } = require('peer');
const port = +(process.argv[2] || 9000);
PeerServer({ port, host: '127.0.0.1', path: '/' }, () => console.log('peer broker on 127.0.0.1:' + port));
