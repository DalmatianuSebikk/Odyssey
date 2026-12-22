#!/usr/bin/env bun
import { runCli } from "./main.ts";

const result = await runCli(process.argv.slice(2));
process.exitCode = result.exitCode;
