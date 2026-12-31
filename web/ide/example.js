export const example = `// Lunar survey · Flight plan
mission = {
  name:string = "Aurora"
  launch:date = 2026-09-24
  crew:int32 = 4
  active:boolean = true
}

// Payload manifest
payload = {
  mass:number = 128.5
  sensors:list<string> = [
    "Spectrometer"
    "Thermal camera"
    "Laser altimeter"
  ]
}

callsign = ~mission.name
`

export const documentExample = ':aeon = {\n  profile = "aeon.gp.profile.v1"\n}\n\nbrief:prose = >`\n  Map the lunar surface.\n  Find polar landing sites.\n`\n\n' + example
