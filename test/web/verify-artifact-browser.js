import assert from "node:assert/strict";
export async function verifyArtifacts(page){
  const legacy=process.argv.includes("--baseline");
  const input=page.getByLabel("Message HAL",{exact:true});
  const pane=page.getByRole("region",{name:"Artifact preview"});
  const scope=page.getByLabel("Mission context for conversation");
  await scope.selectOption("demo");
  async function send(text){
    await input.fill(text);
    const response=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
    await input.press("Control+Enter");
    const result=await response;
    assert.equal(result.status(),200);
    await page.getByRole("button",{name:"Send",exact:true}).waitFor();
  }
  const times=[];
  for(let i=0;i<11;i++){
    const start=performance.now();
    await send("Write a weekly report "+i);
    if(legacy){
      await page.getByText("Save as artifact",{exact:true}).last().click();
      await page.getByText("Preview section",{exact:true}).click();
      await page.locator(".draft-preview strong").first().waitFor();
    }else{
      await pane.locator(".artifact-content strong").first().waitFor();
    }
    if(i)times.push(Math.round(performance.now()-start));
    if(legacy)await page.keyboard.press("Escape");
    else await pane.getByRole("button",{name:"Close preview"}).click();
  }
  console.log(legacy?"Manual":"Automatic","submit to visible preview ms",JSON.stringify(times));
  if(legacy)return;
  await page.getByRole("button",{name:"New conversation",exact:true}).first().click();
  await scope.selectOption("demo");
  await send("Write a weekly report.");
  await pane.getByRole("button",{name:"Save to mission"}).click();
  const drawer=page.getByRole("dialog",{name:"Mission workstation"});
  assert.equal(await drawer.getByLabel("Artifact title").inputValue(),"Weekly operations report");
  assert(await drawer.getByLabel("Section text").evaluate(n=>n.readOnly));
  await page.keyboard.press("Escape");
  await send("Draw a bar chart for the weekly review queue.");
  await pane.getByText("Reviewed",{exact:true}).first().waitFor();
  assert(await pane.evaluate(el=>el.getBoundingClientRect().left>=document.querySelector(".conversation-main").getBoundingClientRect().right-1));
  await pane.getByRole("button",{name:"Sort by value"}).click();
  await pane.getByRole("button",{name:/Reviewed 32/}).click();
  await pane.getByText(/100.0% of peak/).waitFor();
  await pane.getByRole("button",{name:"Revise in chat"}).click();
  assert((await input.inputValue()).startsWith("Revise"));
  await send((await input.inputValue())+"Count four more reviewed items.");
  await pane.getByText("36",{exact:true}).first().waitFor();
  await pane.getByLabel("Artifact revision").selectOption({index:1});
  await pane.getByText("32",{exact:true}).first().waitFor();
  await pane.getByRole("button",{name:"Source",exact:true}).click();
  assert((await pane.locator("pre").textContent()).includes('"data"'));
  await send("Write a Python script that totals three counts.");
  await pane.locator(".syntax-keyword").first().waitFor();
  await send("Create an event timeline.");
  await pane.getByText("Reviewed",{exact:true}).first().click();
  await pane.getByText("Second reviewer signed off").waitFor();
  for(const name of ["relationship graph","data flow diagram"]){
    await send("Draw a "+name+".");
    await pane.locator("svg .edge").first().waitFor();
    await pane.getByRole("button",{name:"Review",exact:true}).click();
    assert(await pane.locator(".connections").innerText().then(s=>s.includes("Archive")));
  }
  await send("Create an HTML page.");
  const frame=pane.locator("iframe");
  await frame.waitFor();
  assert.equal(await frame.getAttribute("sandbox"),"");
  await frame.contentFrame().getByRole("heading",{name:"Review queue"}).waitFor();
  assert.equal(await frame.contentFrame().locator("script,img,form,style,a,input,meta[http-equiv=refresh]").count(),0);
  assert(await frame.evaluate(el=>el.contentDocument===null));
  await page.setViewportSize({width:390,height:844});
  assert(await pane.evaluate(n=>n.scrollWidth===n.clientWidth && n.getBoundingClientRect().right<=innerWidth));
  await pane.getByRole("button",{name:"Expand preview"}).press("Enter");
  assert(await input.isHidden());
  await pane.getByRole("button",{name:"Show alongside chat"}).press("Enter");
  await pane.getByRole("button",{name:"Close preview"}).press("Enter");
  await input.fill("Keep this draft");
  await page.getByRole("button",{name:/Open artifact/}).last().click();
  assert.equal(await input.inputValue(),"Keep this draft");
  await page.keyboard.press("Escape");
  assert.equal(await pane.count(),0);
  await page.setViewportSize({width:1440,height:950});
  await send("Hello");
  assert.equal(await pane.count(),0);
  await send("Write a weekly report in chat only");
  assert.equal(await pane.count(),0);
  await page.reload();
  await page.getByRole("button",{name:/Open artifact/}).last().click();
  await pane.locator("iframe").waitFor();
  await page.getByRole("button",{name:"New conversation",exact:true}).first().click();
  assert.equal(await pane.count(),0);
  await scope.selectOption("");
  await send("Write a report");
  await pane.waitFor();
  assert.equal(await pane.getByRole("button",{name:"Save to mission"}).count(),0);
  console.log("Artifact workspace passed · document, code, HTML isolation, visuals, revision, reload, scope and mobile");
}
