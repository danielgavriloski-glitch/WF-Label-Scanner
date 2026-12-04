import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

// These archived tests require GPS sampling/geofenced hour accrual or a map tab.
// Those features were intentionally removed before 3.7.7. Keep the original
// tests in the repository for their historical branches; never restore GPS to
// satisfy them in the current release. Pure legacy-data tests still run below.
const legacyGps=new Set(['battery-stops.test.js','gps-performance.test.js','route-day-browser.test.js','workday-integration.test.js']);
const current=readdirSync('tests').filter(name=>name.endsWith('.test.js')&&!legacyGps.has(name)).sort().map(name=>'tests/'+name);
if(!current.length)throw Error('No current Android regression tests found');
console.log('Current GPS-free release: '+current.length+' regression files. Four archived GPS-mode tests are outside this release.');
const result=spawnSync(process.execPath,['--test',...current],{stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
