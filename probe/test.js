import assert from "node:assert/strict";
import cases from "./cases.js";
import {run} from "./local.js";
for (const [input,expected] of cases) assert.deepEqual(run(input),expected);
