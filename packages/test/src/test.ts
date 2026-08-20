import { GameBoy } from "@pocketwright/core";
export interface GameBoyTestContext { gameboy: GameBoy; }
interface TestDef { name: string; fn: (ctx: GameBoyTestContext) => Promise<void>|void }
const tests: TestDef[] = [];
export function test(name:string, fn:TestDef["fn"]) { tests.push({name,fn}); }
export const expect: any = (actual:any)=>({
  toBe(exp:any){ if(actual!==exp) throw new Error(`Expected ${exp} but got ${actual}`); },
  toEqual(exp:any){ if(JSON.stringify(actual)!==JSON.stringify(exp)) throw new Error(`Not equal`); },
  toStrictEqual(exp:any){ if(JSON.stringify(actual)!==JSON.stringify(exp)) throw new Error(`Not equal`); },
});
export async function runAllTests(){ let passed=0, failed=0; for(const t of tests){const gb=new GameBoy({model:"DMG"}); try{ await t.fn({gameboy:gb}); passed++; console.log(`✓ ${t.name}`);}catch(e:any){failed++; console.error(`✗ ${t.name}: ${e?.message??e}`);} } return {passed,failed}; }
