// One line per event, read with: journalctl --user -u nextmove-bridge -f
export const log = (...parts) => console.log(new Date().toISOString(), ...parts);
export const warn = (...parts) => console.warn(new Date().toISOString(), 'WARN', ...parts);
