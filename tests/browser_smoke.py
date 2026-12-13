"""Essai navigateur optionnel : pip install playwright, puis python tests/browser_smoke.py."""
import asyncio
import os
import subprocess
import sys
from pathlib import Path

from playwright.async_api import async_playwright


async def main():
    root = Path(__file__).resolve().parents[1]
    env = {**os.environ, 'SERVER_ADDR': '127.0.0.1:18087'}
    server = subprocess.Popen([sys.executable, str(root / 'server' / 'main.py')], env=env, stdout=subprocess.DEVNULL)
    try:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',
                headless=True, args=['--enable-unsafe-swiftshader'])
            pages, contexts, errors = [], [], []
            try:
                for i in range(6):
                    context = await browser.new_context(viewport={'width': 1360, 'height': 850})
                    contexts.append(context)
                    page = await context.new_page()
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    for attempt in range(20):
                        try:
                            await page.goto('http://127.0.0.1:18087/', wait_until='domcontentloaded')
                            break
                        except Exception:
                            if attempt == 19:
                                raise
                            await asyncio.sleep(.2)
                    await page.locator('#name').fill(f'Joueur {i+1}')
                    await page.locator('#room').fill('essai')
                    await page.locator('#join-form button').click()
                    await page.locator('#lobby:not(.hidden)').wait_for()
                    pages.append(page)
                await pages[0].locator('.slot').nth(5).wait_for()
                for page in pages:
                    await page.locator('#ready').click()
                for page in pages:
                    await page.locator('#race:not(.hidden)').wait_for()
                await pages[0].wait_for_function("document.querySelector('#overlay').classList.contains('hidden')", timeout=30000)
                await pages[0].bring_to_front()
                await pages[0].keyboard.down('KeyW')
                await asyncio.sleep(1)
                speed = int(await pages[0].locator('#speed').inner_text())
                assert speed > 0, f'La voiture ne bouge pas : {speed}'
                await pages[0].keyboard.up('KeyW')
                assert not errors, errors
                print(f'Six clients connectés, course démarrée, vitesse {speed}, aucune erreur JavaScript.')
            finally:
                for context in contexts:
                    await context.close()
                await browser.close()
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == '__main__':
    asyncio.run(main())
