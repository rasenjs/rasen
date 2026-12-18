import { execSync } from 'node:child_process'
import fs from 'node:fs'
const names = ['container20','container40','container40hc','jersey_barrier','light_mast','fence_panel','guard_booth','gate_arm','bollard_mooring','bollard_post','relay_node','shelf_rack','stairs_metal','catwalk','reefer_unit','barrel','pallet','pallet_stack','crate_wood','crate_stack','ibc_tote','forklift','cable_reel','tire_stack','dumpster','generator','jerry_can','traffic_cone','gas_cylinders','tarp_cargo','sandbags','toolbox_cart','floodlight_stand','cardboard_boxes','pipe_stack','sign_post']
for (const n of names) {
  try {
    execSync(`node examples/saltline/scripts/shot.mjs "http://localhost:3040/?show=props&names=${n}" examples/saltline/scripts/o-${n}.png 2500`, { stdio: 'ignore' })
    execSync(`node examples/saltline/scripts/shot.mjs "http://localhost:3019/?show=props&names=${n}" examples/saltline/scripts/p-${n}.png 4000`, { stdio: 'ignore' })
    console.log('done', n)
  } catch (e) { console.log('fail', n, e.message.slice(0,100)) }
}
