import {existsSync} from "node:fs";
/** Only the local process handles credentials. Never accept a key in a web request. */
export interface Keyring {
  prompt(host:string):Promise<string>;
  get(id:string):Promise<string|null>;
  set(id:string,value:string):Promise<void>;
  remove(id:string):Promise<void>;
}

const service="org.odyssey.workstation.connections";
export function platformSettings(platform:string,env:Readonly<Record<string,string|undefined>>,exists:(path:string)=>boolean){
  const mac=platform==="darwin",win=platform==="win32";
  const name=mac?"macOS Keychain":win?"Windows Credential Manager":platform==="linux"?"Linux Secret Service":"System vault";
  const root=env.SystemRoot??env.SYSTEMROOT??"C:\\Windows";
  const powershell=root+"\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const linuxPrompt=platform==="linux" && (env.DISPLAY||env.WAYLAND_DISPLAY)
    ? ["/usr/bin/zenity","/usr/bin/kdialog","/run/current-system/sw/bin/zenity","/run/current-system/sw/bin/kdialog"].find(exists)
    : undefined;
  const available=win?exists(powershell):mac?exists("/usr/bin/osascript")&&!env.SSH_TTY:!!linuxPrompt;
  const help=mac?"Use a local desktop session and unlock Keychain.":
    win?"Use a Windows desktop with Windows PowerShell, WPF and Credential Manager.":
    platform==="linux"?"Use a desktop session with Zenity or KDialog, libsecret and an unlocked Secret Service keyring.":
    "System key storage is unavailable on this platform.";
  function command(host:string):string[]{
    if(!available)throw Error("No system dialog");
    if(!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw Error("Invalid destination");
    const label="Odyssey · API key for "+host;
    if(mac) return ["/usr/bin/osascript","-e",
      'text returned of (display dialog "'+label+'" default answer "" with hidden answer buttons {"Cancel","Save"} default button "Save" cancel button "Cancel" with title "Odyssey")'];
    if(linuxPrompt)return linuxPrompt.endsWith("kdialog")?[linuxPrompt,"--password",label]:[linuxPrompt,"--password","--title="+label];
    if(win)return [powershell,
      "-NoProfile","-NonInteractive","-STA","-Command",
      "Add-Type -AssemblyName PresentationFramework; $w=New-Object Windows.Window; $w.Title='"+label+"'; $w.Width=440; $w.Height=130; $p=New-Object Windows.Controls.StackPanel; $w.Content=$p; $v=New-Object Windows.Controls.PasswordBox; $v.Margin=10; $b=New-Object Windows.Controls.Button; $b.Content='Save'; $b.IsDefault=$true; $b.Add_Click({$w.DialogResult=$true}); [void]$p.Children.Add($v); [void]$p.Children.Add($b); if($w.ShowDialog()){[Console]::Write($v.Password)}"];
    throw Error("Unsupported platform");
  }
  return {name,help,available,command,persist:win?"local" as const:undefined};
}
export const systemVault=platformSettings(process.platform,process.env,existsSync);
export const nativeKeyring:Keyring={
  async prompt(host){
    const child=Bun.spawn({cmd:systemVault.command(host),stdin:"ignore",stdout:"pipe",stderr:"ignore",
      env:Object.fromEntries(["HOME","USER","PATH","TMPDIR","DISPLAY","WAYLAND_DISPLAY","XAUTHORITY","XDG_RUNTIME_DIR","DBUS_SESSION_BUS_ADDRESS","LANG","SystemRoot","SYSTEMROOT","TEMP","USERPROFILE","APPDATA","LOCALAPPDATA"]
        .flatMap(key=>process.env[key] ? [[key,process.env[key]!]] : []))});
    const timer=setTimeout(()=>child.kill(),120000);
    try {
      const [code,text]=await Promise.all([child.exited,new Response(child.stdout).text()]);
      return code===0?text.trim():"";
    } finally {clearTimeout(timer);}
  },
  get:name=>Bun.secrets.get({service,name}),
  async set(name,value){await Bun.secrets.set({service,name,value,...(systemVault.persist?{persist:systemVault.persist}:{})});},
  async remove(name){await Bun.secrets.delete({service,name});},
};

/** Dedicated namespace for generated, per-reservation synthetic account secrets.
 * Account selection is explicit; this vault never prompts for a real password. */
const assessmentService="org.odyssey.workstation.assessment";
export const nativeAssessmentKeyring:Keyring={
  async prompt(){throw Error("Only provisioned synthetic assessment credentials are supported.");},
  get:name=>Bun.secrets.get({service:assessmentService,name}),
  async set(name,value){await Bun.secrets.set({service:assessmentService,name,value,...(systemVault.persist?{persist:systemVault.persist}:{})});},
  async remove(name){await Bun.secrets.delete({service:assessmentService,name});},
};
