import { dlopen, FFIType, ptr } from 'bun:ffi';

const [from, to] = process.argv.slice(2).map((file) => ptr(Buffer.from(`${file}\0`)));
const { symbols } = dlopen('/usr/lib/libSystem.B.dylib', { clonefile: { args: [FFIType.cstring, FFIType.cstring, FFIType.u32], returns: FFIType.i32 } });
process.exit(symbols.clonefile(from, to, 0) === 0 ? 0 : 1);
