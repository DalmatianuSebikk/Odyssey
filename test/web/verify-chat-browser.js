import assert from "node:assert/strict";

// Feed one frame at a time so intermediate UI states are independent of provider latency.
export async function verifyChat(page){
  const input=page.getByLabel("Message HAL",{exact:true});
  await page.locator(".chat-empty [data-state=waiting]").waitFor();
  await page.evaluate(()=>{
    const upstream=window.fetch;
    window.fetch=(url,options)=>{
      if(url!=="/api/chat/stream")return upstream(url,options);
      return Promise.resolve(new Response(new ReadableStream({start(controller){
        window.endReply=()=>controller.close();
        window.sendFrame=(type,data)=>controller.enqueue(new TextEncoder().encode(
          "event: "+type+"\ndata: "+JSON.stringify(data)+"\n\n"));
        options.signal.addEventListener("abort",()=>controller.error(new DOMException("Aborted","AbortError")));
      }})));
    };
  });
  const send=(type,data)=>page.evaluate(([type,data])=>window.sendFrame(type,data),[type,data]);
  const activity=(kind,name,state)=>send("activity",{kind,name,state,arguments:"PRIVATE",thinking:"PRIVATE"});
  const status=page.locator(".turn-status [role=status]");
  const panel=page.locator(".turn-activity");
  const stream=page.locator(".chat-stream");
  await input.fill("Summarize this week's delivery report. What percentage of orders arrived on time?");
  await input.press("Control+Enter");
  await status.getByText("Thinking",{exact:true}).waitFor();
  await activity("skill","skill.weekly-report","included");
  await activity("mcp","mcp-server.delivery-records","reading");
  await status.getByText("Reading resource").waitFor();
  await activity("mcp","mcp-server.delivery-records","completed");
  await activity("tool","odyssey_percentage","approval");
  await status.getByText("Awaiting approval").waitFor();
  await activity("tool","odyssey_percentage","running");
  await activity("tool","odyssey_percentage","completed");
  await panel.getByText("Completed",{exact:true}).nth(1).waitFor();
  assert.equal(await panel.locator("li").count(),3);
  assert.match(await page.locator("#inspect-hal").innerText(),/Chat active/);
  const accessibility=await stream.ariaSnapshot();
  assert(accessibility.includes("status: Thinking") && accessibility.includes('list "Activity for this reply"'));
  assert(!await stream.evaluate(el=>el.textContent.includes("PRIVATE")));
  assert.equal(await page.locator(".optics").count(),0);
  for(const [width,height] of [[1440,950],[1280,800],[1024,640],[390,844],[320,640]]){
    await page.setViewportSize({width,height});
    assert(await stream.evaluate(el=>el.clientHeight>innerHeight*.45 && el.scrollWidth===el.clientWidth));
    assert(await page.locator(".composer-wrap").evaluate(el=>el.scrollWidth===el.clientWidth));
  }
  await page.setViewportSize({width:1280,height:800});
  await send("delta",{text:"Weekly summary.\n\n".repeat(60)});
  await status.getByText("Responding").waitFor();
  assert(await stream.evaluate(el=>el.scrollTop>0));
  await stream.evaluate(el=>{el.scrollTop=0;});
  await send("delta",{text:"Last line."});
  await page.getByText("Last line.",{exact:true}).waitFor({state:"attached"});
  assert.equal(await stream.evaluate(el=>el.scrollTop),0);
  await page.getByRole("button",{name:"Stop",exact:true}).click();
  await page.getByText(/Generation stopped by operator/).waitFor();
  assert.equal(await status.count(),0);
  await input.fill("Check the next report.");
  await input.press("Control+Enter");
  await status.getByText("Thinking").waitFor();
  await activity("tool","odyssey_percentage","approval");
  await activity("tool","odyssey_percentage","blocked");
  await panel.last().getByText("Blocked").waitFor();
  assert.equal(await panel.last().locator("li").count(),1);
  await send("error",{error:"Approval declined."});
  await page.evaluate(()=>window.endReply());
  await status.waitFor({state:"detached"});
  await page.locator(".msg-system-event").last().locator("summary").first().press("Enter");
  await panel.last().locator("summary").press("Enter");
  await panel.last().getByText("Blocked").waitFor();
  assert.equal(await page.locator(".optics").count(),0);
}
