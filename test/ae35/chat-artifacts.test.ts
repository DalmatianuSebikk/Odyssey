import {expect,test} from "bun:test";
import {planArtifact, describeArtifact} from "../../src/ae35/chat-artifacts.ts";

const cases=[
  ["Write a weekly report", "document", "# Weekly review\n\n## Summary\n\nAll 12 updates were reviewed."],
  ["Draft an executive summary", "document", "# Summary\n\nThe draft is ready for review."],
  ["Generate a Python script", "code", "\x60\x60\x60python\nprint(12)\n\x60\x60\x60"],
  ["Create a JSON file", "code", '{"status":"ready"}'],
  ["Write a YAML configuration", "code", "title: Weekly report\nsize: 12"],
  ["Build an HTML page", "html", "<h1>Weekly</h1><p>12 updates.</p>"],
  ["Plot a bar chart", "chart", '{"title":"Updates","data":[{"label":"Drafts","value":12}]}'],
  ["Create an event timeline", "timeline", '{"events":[{"date":"Monday","label":"Opened"}]}'],
  ["Draw a relationship graph", "graph", '{"edges":[{"from":"A","to":"B","label":"reviews"}]}'],
  ["Show a data flow diagram", "diagram", '{"edges":[{"from":"A","to":"B"}]}'],
] as const;
for(const [request,kind,answer] of cases)test("artifact selection · "+request,()=>{
  const plan=planArtifact(request);
  expect(plan?.kind).toBe(kind);
  const artifact=describeArtifact(answer,"reply",plan);
  expect(artifact).toMatchObject({kind,rootId:"reply",revision:1});
  expect(answer.slice(artifact!.start,artifact!.end)).not.toContain("\x60\x60\x60");
});

test("questions, short examples, mock echoes, refusals and broken structures stay in chat",()=>{
  for(const text of ["What is a chart?","Explain how to build a report","How do I write a Python script?",
    "Summarize the weekly report for our team.","Don't create a chart.","Hello","Review this HTML"])
    expect(planArtifact(text)).toBeNull();
  for(const body of ["\x60\x60\x60js\nx()\n\x60\x60\x60","\x60\x60\x60python\nprint('unfinished')","ok"])
    expect(describeArtifact(body,"r",null)).toBeUndefined();
  expect(describeArtifact("I cannot create this report.","r",planArtifact("Write a report"))).toBeUndefined();
  expect(describeArtifact("[SYNTHETIC MOCK — local] test","r",planArtifact("Draft a brief"))).toBeUndefined();
  for(const body of ['{"data":[]}','{"data":[{"label":"x","value":1e999}]}','{"data":[{}]}'])
    expect(describeArtifact(body,"r",planArtifact("Plot a chart"))).toBeUndefined();
});
test("substantial fenced files and long structured documents can open without an explicit request",()=>{
  const body="Here is the file.\n\n\x60\x60\x60py\n"+"print('draft')\n".repeat(12)+"\x60\x60\x60\n";
  const file=describeArtifact(body,"r",null)!;
  expect(file.kind).toBe("code");
  expect(body.slice(file.start,file.end)).toBe("print('draft')\n".repeat(12).trimEnd());
  expect(describeArtifact("# Notes\n\n## Status\n"+"reviewed ".repeat(120),"r",null)?.kind).toBe("document");
});

test("fences preserve indentation, carriage returns and trailing spaces within the selected file",()=>{
  const text="Example\r\n\x60\x60\x60python\r\ndef f():\r\n    return 'ok'  \r\n\x60\x60\x60\r\n";
  const picked=describeArtifact(text,"reply",planArtifact("Write a Python script"))!;
  expect(text.slice(picked.start,picked.end)).toBe("def f():\r\n    return 'ok'  ");
  expect(planArtifact("Write a report about Python")?.kind).toBe("document");
  expect(planArtifact("Write a chart in chat only")).toBeNull();
});
test("visual rows and reply size are bounded",()=>{
  const chart=planArtifact("Plot a chart");
  expect(describeArtifact(JSON.stringify({data:Array(33).fill({label:"A",value:2})}),"r",chart)).toBeUndefined();
  expect(describeArtifact("# Notes\n"+"x".repeat(64000),"r",planArtifact("Write a report"))).toBeUndefined();
});
