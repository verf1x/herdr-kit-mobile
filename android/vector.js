// Ephemeral interop fixture. Do not retain the private key in source control.
import {ec, nonce, publicText, sessionKeys} from "../pwa/secure.js";
import {writeFileSync,mkdirSync} from "node:fs";

const key = () => crypto.subtle.generateKey(ec,true,["deriveBits"]);
const phonePair=await key(), desktopPair=await key();
const phone={key:await publicText(phonePair.publicKey),nonce:nonce()};
const computer={key:await publicText(desktopPair.publicKey),nonce:nonce()};
const origin="https://shop.example", code="ABCDEFGHIJKLMNOP";
const setup={origin,code,computer,phone};
const desktop=await sessionKeys({...setup,privateKey:desktopPair.privateKey,desktop:true});
const mobile=await sessionKeys({...setup,privateKey:phonePair.privateKey});
const directory=new URL("./build/fixture/",import.meta.url);
mkdirSync(directory,{recursive:true});
writeFileSync(new URL("vector.json",directory),JSON.stringify({
  ...setup, key:Buffer.from(await crypto.subtle.exportKey("pkcs8",phonePair.privateKey)).toString("base64"),
  pin:desktop.pin,proof:await mobile.seal("proof"),message:await desktop.seal("hello")
}));
