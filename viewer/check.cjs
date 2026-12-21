const {chromium}=require("playwright-core");
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
 try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.on('pageerror',e=>console.log(e.message));
 page.on('console',msg=>console.log(msg.text().slice(0,130)));
 await page.goto('http://127.0.0.1:8765/');
 await page.waitForSelector('body[data-ready]',{state:'attached',timeout:45000});
 await page.waitForTimeout(1600);
 await page.screenshot({path:'room.png'});
 await page.getByText('钢琴',{exact:true}).click();
 await page.waitForTimeout(1500);
 await page.screenshot({path:'piano.png'});
 await page.keyboard.press('r');
 console.log(await page.locator('#stats').textContent());
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

