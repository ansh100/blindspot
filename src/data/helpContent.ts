export type HelpTopicId =
  // Target Tab
  | 'target_altitude'
  | 'target_rcs'
  | 'atmosphere'
  | 'soj_jammer'
  | 'spj_jammer'
  // Radars Tab
  | 'radar_bands'
  | 'cone_of_silence'
  | 'emcon_ambush'
  | 'iaccs_c2'
  | 'radar_sectors'
  | 'faction_lock'
  // Attack Tab
  | 'multi_axis_pincer'
  | 'salvo_playback'
  | 'doppler_notch'
  | 'dem_z11_profile'
  | 'ballistic_trajectory'
  | 'bmd_upper_tier'
  // Sim Tab
  | 'monte_carlo_ci'
  | 'keepout_ring'
  | 'firing_doctrine'
  | 'networked_iaccs'
  | 'sead_arms'
  | 'sensitivity_sweep'
  | 'ab_diff'
  // Map Controls
  | 'terrain_3d'
  | 'strategic_overview'
  | 'cuas_ew_dome';

export interface HelpTopic {
  readonly id: HelpTopicId;
  readonly title: string;
  readonly summary: string;
  readonly impact: string;
}

export const HELP_TOPICS: Readonly<Record<HelpTopicId, HelpTopic>> = {
  target_altitude: {
    id: 'target_altitude',
    title: 'Target Altitude (AGL vs. MSL)',
    summary:
      'AGL (Above Ground Level) hugs local terrain like a terrain-following cruise missile. MSL (Mean Sea Level) holds constant altitude above sea level, as high-flying aircraft typically do.',
    impact:
      'Lower AGL hides threats behind Himalayan ridges and Earth curvature; setting low MSL over high plateaus like Ladakh can place targets below mountain terrain.',
  },
  target_rcs: {
    id: 'target_rcs',
    title: 'Target RCS & Aspect Signature',
    summary:
      'Radar Cross-Section (m²) sets how strongly a target reflects radar energy using 4th-root range scaling (R_eff ∝ σ^0.25) plus smooth 3-zone nose/beam/tail aspect multipliers.',
    impact:
      'Stealth jets cut head-on detection dramatically, but flanking a radar beam-on (90°) or illuminating them with VHF radars breaks low-observable stealth.',
  },
  atmosphere: {
    id: 'atmosphere',
    title: 'Atmospheric RF Propagation',
    summary:
      'Controls how Earth’s atmosphere refracts and attenuates radar beams: Standard 4/3-Earth (8,495 km), Maritime Ducting (k = 2.0, 12,742 km), or heavy Monsoon Rain.',
    impact:
      'Maritime ducting dramatically extends sea-skimming radar horizons over water, while Monsoon Rain attenuates X/C-band fire-control radars while leaving VHF unaffected.',
  },
  soj_jammer: {
    id: 'soj_jammer',
    title: 'Standoff EW Jammer (SOJ)',
    summary:
      'Deploys a draggable standoff electronic-warfare aircraft projecting a 35° jamming strobe toward victim radars, evaluated with real DEM terrain shielding.',
    impact:
      'Carves a severe mainlobe (±12°) burn-through notch and moderate sidelobe loss into unshielded radars, weighted by power, range, and band ECCM resilience.',
  },
  spj_jammer: {
    id: 'spj_jammer',
    title: 'Self-Protection Jamming (SPJ)',
    summary:
      'Models onboard defensive EW pods carried by non-expendable manned strike aircraft (Stealth Jets and 4.5-Gen Fighters).',
    impact:
      'Reduces X/C/S-band fire-control tracking range by ~16–22% until burn-through; automatically ignored for expendable cruise missiles and drones.',
  },
  radar_bands: {
    id: 'radar_bands',
    title: 'Frequency Bands & VHF Resonance',
    summary:
      'Each radar operates in VHF, S, C, or X band. Long-wavelength VHF radars (1.5 m) experience strong Rayleigh/Mie stealth resonance (25× on stealth jets) and bend modestly over gentle ridges via Bullington diffraction.',
    impact:
      'VHF EWRs detect stealth aircraft far out to cue IACCS SAMs, while X/C-band fire-control radars stay sharply optical LOS and suffer more in rain and jamming.',
  },
  cone_of_silence: {
    id: 'cone_of_silence',
    title: 'Overhead Cone of Silence',
    summary:
      'Ground radars have a mechanical/electronic elevation ceiling (75°–82°), creating a narrow blind cone directly overhead; AWACS has full 90° coverage.',
    impact:
      'High-altitude targets passing directly above a ground site briefly drop organic tracking unless overlapping neighbor radars or IACCS fill the gap.',
  },
  emcon_ambush: {
    id: 'emcon_ambush',
    title: 'Skynet-Style EMCON Ambush',
    summary:
      'In Ambush mode (with IACCS + EWR/AWACS cueing), a ground SAM stays RF-silent until the threat closes inside 65% of engagement range, then pops up with a +3 s warm-up.',
    impact:
      'Silent SAMs cannot be locked by SEAD ARMs, and emitting Ambush SAMs execute a 45 s EMCON Blink (0.35× ARM Pk) when attacked—dramatically boosting battery survival.',
  },
  iaccs_c2: {
    id: 'iaccs_c2',
    title: 'IACCS C2 / Relay Node (280 km)',
    summary:
      'Explicit command-and-control datalink relay infrastructure linking remote sensors (VHF EWR, AWACS) to firing SAM batteries within 280 km (multi-hop supported).',
    impact:
      'With 0 C2 nodes placed, IACCS acts as an abstract theater network. Once C2 nodes are placed, destroying them via SEAD forces dependent SAMs back to autonomous LOS.',
  },
  radar_sectors: {
    id: 'radar_sectors',
    title: 'Directional Radar Sectors',
    summary:
      'Phased-array fire-control radars like Patriot PAC-3 scan a fixed directional sector (e.g. 120° azimuth) rather than 360° omni-directionally.',
    impact:
      'Leaves a blind rear arc that multi-axis 180° pincer raids can exploit unless overlapping batteries or omni-directional sensors cover the flank.',
  },
  faction_lock: {
    id: 'faction_lock',
    title: 'Defender Faction Lock & Sandbox Mode',
    summary:
      'By default, SAM placement, Quick-Deploy templates, and Gap-Filler optimization lock to the real-world operator arsenal of the active defended theater (India, Pakistan, PLA, NATO, or Russia). Universal support nodes (VHF EWR, AWACS, IACCS C2, Custom) stay available to every faction.',
    impact:
      'Prevents cross-border arsenal mismatches (e.g., Indian SAMs defending Pakistani bases). Toggle Sandbox Unlock ON anytime to mix any systems freely for hypothetical studies.',
  },
  multi_axis_pincer: {
    id: 'multi_axis_pincer',
    title: 'Multi-Axis Coordinated Pincer (TOT)',
    summary:
      'Plots 1 to 4 simultaneous inbound corridors synchronized by Time-on-Target (TOT) so unequal-length routes still arrive at the defended asset together.',
    impact:
      'Forces shared SAM batteries to divide fire-control channels and magazines across opposing bearings, exposing directional sector blind spots.',
  },
  salvo_playback: {
    id: 'salvo_playback',
    title: 'Live Multi-Payload Salvo Playback',
    summary:
      'Animates 1–12 real strike payloads plus 0–4 decoys across all active axes against the real shared SAM battery pool, channels, magazines, and 3D PN interceptor flyouts.',
    impact:
      'Watch channels saturate in real time: clean intercepts flash cyan/emerald, Keep-Out violations flash amber, and surviving leakers strike the target in red.',
  },
  doppler_notch: {
    id: 'doppler_notch',
    title: 'Pulse-Doppler Ground Clutter Notch',
    summary:
      'Low-altitude overland threats (<1,500 m AGL) flying nearly perpendicular to a Doppler radar (<25 m/s radial closing velocity) blend into ground clutter returns.',
    impact:
      'Degrades scan detection probability and triggers 12 s Kalman coasting unless a non-Doppler VHF EWR or geometrically offset IACCS sensor holds track.',
  },
  dem_z11_profile: {
    id: 'dem_z11_profile',
    title: 'Hybrid DEM z11 (~75 m) 2D Profile',
    summary:
      'Samples high-resolution z11 elevation pixels directly along the 1D strike corridor while keeping base z8–z10 tiles for wide viewsheds (auto-falling back if >36 tiles).',
    impact:
      'Captures sharp Himalayan ridge masking, minimum visible altitude envelopes, and lofted 3D interceptor arcs with Pitbull handover pins.',
  },
  ballistic_trajectory: {
    id: 'ballistic_trajectory',
    title: 'Ballistic & Quasi-Ballistic Trajectories',
    summary:
      'Ballistic MRBMs climb to 80–160 km exo-atmospheric apogees and dive at Mach 8.5, while Quasi-Ballistic SRBMs fly depressed 35–55 km arcs with a 15G endo-atmospheric pull-up below 20 km.',
    impact:
      'High apogees expose ballistic missiles to long-range BMD radars above the terrain horizon, but extreme Mach 5.5–8.5 reentry speeds compress terminal engagement windows and defeat non-BMD SAMs.',
  },
  bmd_upper_tier: {
    id: 'bmd_upper_tier',
    title: 'Upper-Tier Exo/Endo BMD & Altitude Floors',
    summary:
      'Hit-to-kill upper-tier BMD interceptors (AD-2, THAAD, HQ-19, S-500, AD-1) engage ballistic warheads at 15–180 km altitude using IR seekers and DACS thrusters above the dense atmosphere.',
    impact:
      'Enforces real minimum intercept altitude floors (15–40 km): upper-tier BMD cannot shoot down low-altitude cruise missiles, requiring layered terminal SAMs (S-400, Patriot PAC-3, Kusha-M3) below.',
  },
  monte_carlo_ci: {
    id: 'monte_carlo_ci',
    title: 'Seeded Monte Carlo & 95% Wilson CI',
    summary:
      'Runs 100–1,000 reproducible stochastic trials (Mulberry32 PRNG) modeling scan Pd, reaction jitter, 8% BDA error, common-mode salvo failure caps, and ammo burn.',
    impact:
      'The 95% Wilson score confidence interval bounds true penetration and mission-kill risk accurately even near 0% or 100% outcomes.',
  },
  keepout_ring: {
    id: 'keepout_ring',
    title: 'Threat-Aware Keep-Out Ring',
    summary:
      'Defines the minimum safe intercept radius around the Defended Target: 2.5 km terminal blast/debris for expendable missiles & drones, or full 15–30 km standoff for manned jets.',
    impact:
      'Prevents unrealistic late kills after a fighter has already released standoff glide bombs; switchable between Threat-Aware, Strict Standoff, and OFF.',
  },
  firing_doctrine: {
    id: 'firing_doctrine',
    title: 'Firing Doctrine (WRA)',
    summary:
      'Sets Weapon Release Authority: 1-Shot conserves ammo, Shoot-Look-Shoot (SLS) fires a 2nd round after 2.5 s BDA if needed, and Shoot-Shoot-Look (SSL) launches paired 2-round salvos.',
    impact:
      'SSL maximizes single-target kill probability against fast threats, while 1-Shot or SLS preserves magazines against large saturation salvos and decoys.',
  },
  networked_iaccs: {
    id: 'networked_iaccs',
    title: 'Networked IACCS (Engage-on-Remote)',
    summary:
      'Links radars, VHF EWRs, and AWACS into an Integrated Air Command & Control System so valley-masked SAMs can fire on remote sensor tracks (+2 s handoff, 0.94× Pk).',
    impact:
      'Turns isolated terrain-shadowed batteries into a cohesive layered shield; if explicit IACCS C2 nodes are placed, connectivity requires surviving 280 km datalink paths.',
  },
  sead_arms: {
    id: 'sead_arms',
    title: 'SEAD Anti-Radiation Missiles (ARMs)',
    summary:
      'Launches 0–6 Mach 3.6 RudraM-II class ARMs TOT-synchronized to arrive 10–35 s ahead of the main strike, homing on active C2 nodes and emitting SAM radars.',
    impact:
      'Suppresses Always-On radars to open dead corridors for follow-on weapons, while point-defense SAMs can shoot ARMs down and EMCON Ambush batteries blink to survive.',
  },
  sensitivity_sweep: {
    id: 'sensitivity_sweep',
    title: 'Parametric Sensitivity Sweeps (CRN)',
    summary:
      'Automatically sweeps Altitude (forced AGL), Salvo Size (1–24w), or Target RCS (0.005–5 m²) using Common Random Numbers (same seed across points).',
    impact:
      'Minimizes Monte Carlo jitter to expose crisp terrain-masking floors, channel saturation knees (≥50% risk), and stealth detection crossovers.',
  },
  ab_diff: {
    id: 'ab_diff',
    title: 'Same-Seed A/B Layout Diff',
    summary:
      'Pins your current simulation as Baseline (A) and re-runs a modified defense layout (B) on the exact same PRNG seed.',
    impact:
      'Isolates true tactical delta across Penetration %, Mission-Kill %, Interceptors, Radars Suppressed, and Cost-Exchange (Def:Off) with green = improvement.',
  },
  terrain_3d: {
    id: 'terrain_3d',
    title: 'True 3D Terrain Mode (1.4× DEM)',
    summary:
      'Extrudes live AWS Mapzen Terrarium DEM elevation directly inside MapLibre with subtle dark hillshade relief and a 56° tactical horizon tilt. Right-drag (desktop) or two-finger drag (mobile) to orbit and tilt.',
    impact:
      'Makes Himalayan ridge lines, Indus valley corridors, and mountain radar-shadow blind spots immediately intuitive in 3D while keeping viewsheds, SAM arcs, and salvo markers crisp.',
  },
  strategic_overview: {
    id: 'strategic_overview',
    title: 'South Asia Strategic IADS Overview (2026)',
    summary:
      'Displays public / OSINT regional air-defense estimates across India, Pakistan, and China Western Theater Command in pure WebGL without launching boot-time DEM raycasting.',
    impact:
      'Filter by nation or defense tier, inspect any hub, and click Focus & Defend or Plan Strike Here to drill down into live Terrarium DEM raycasting and full-spectrum layered simulation.',
  },
  cuas_ew_dome: {
    id: 'cuas_ew_dome',
    title: 'Counter-UAS & EW Soft-Kill Dome',
    summary:
      'Models close-in RF/GPS soft-kill jamming and radar-guided AAA (e.g. DRDO D4 / Akash Tarang, KORKUT / ŞAHİN, PLA C-UAS) protecting airbases out to 12 km below 4 km altitude.',
    impact:
      'Neutralizes low-cost OWA drone swarms (Pk 0.85) so long-range SAMs conserve expensive S-400 / HQ-9 interceptors, with modest close-in (≤4 km) CIWS capability against subsonic cruise missiles.',
  },
};

export const HELP_TOPIC_IDS: readonly HelpTopicId[] = Object.keys(HELP_TOPICS) as HelpTopicId[];
