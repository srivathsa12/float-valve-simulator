// Runs the 12 solver checks without a browser: node tests/test.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
vm.runInThisContext(read('kernel.js') + read('verify.js') + ';this.V = Verify');

let failed = 0;
for (const r of V.runAll()) {
  console.log(r.pass ? 'PASS' : 'FAIL', r.name, '|', r.detail);
  if (!r.pass) failed++;
}
process.exitCode = failed ? 1 : 0;
