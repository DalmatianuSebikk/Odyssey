import { exec } from "child_process";

export function handleUpload(userInput) {
  exec("convert " + userInput);
}
