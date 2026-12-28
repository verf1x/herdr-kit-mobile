import {chromium} from 'playwright'
import assert from 'node:assert/strict'
const browser=await chromium.launch()
try {
 for(const width of [375,950]){
 const page=await browser.newPage({viewport:{width,height:800}})
 await page.goto(new URL('./prototype.html',import.meta.url).href)
 const click=text=>page.getByText(text,{exact:true}).first().click({timeout:2000})
 await page.locator('.row').first().click({timeout:2000})
 await page.fill('[name=task]','Demo')
 await click('Создать')
 await click('＋ Дочерний')
 await page.fill('[name=task]','Test')
 await click('Создать')
 await click('Передать контекст')
 await click('Создать')
 assert.match(await page.innerText('article'),/Контекст из/)
 await click('‹ Треды')
 await page.fill('section input','demo')
 assert.equal(await page.locator('.row').count(),1)
 await click('Настройки')
 await click('Активность')
 await page.selectOption('#device','Air')
 assert.equal(await page.locator('.row').count(),1)
 await click('Проекты')
 assert.equal(await page.locator('.row').count(),1)
 }
}finally{await browser.close()}
