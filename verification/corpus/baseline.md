# Engine corpus tier: the baseline

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49004127874.

## Engine corpus, through the adapter

55 files: 51 imported, 51 prepared, 38 meshed (verdicts: pass 32, warn 5, fail 1); 1462 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s | Light lane |
|---|---|---|---|---|---|---|---|---|---|
| A01 | A/A01_cube_100.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 7.7 | yes, 11 s |
| A02 | A/A02_cylinder_r25_h100.step | ok | 1 / 3 | ok | ok | 17,699 | pass (0 / 0) | 6.3 | yes, 10 s |
| A03 | A/A03_sphere_r50.step | ok | 1 / 1 | ok | ok | 16,814 | pass (0 / 0) | 6.1 | yes, 10 s |
| A04 | A/A04_tube_ri20_ro25_l200.step | ok | 1 / 4 | ok | ok | 163,561 | pass (0 / 0) | 18.7 | yes, 25 s |
| A05 | A/A05_torus_R60_r10.step | ok | 1 / 1 | ok | ok | 2,151 | pass (0 / 0) | 6.6 | yes, 10 s |
| A06 | A/A06_cantilever_200x20x20.step | ok | 1 / 6 | ok | ok | 2,051 | pass (0 / 0) | 6.0 | yes, 9 s |
| B01 | B/B01_thin_plate_1mm_slot.step | ok | 1 / 11 | ok | refused: mesh_too_large |  |  | 19.0 | yes, 24 s |
| B02 | B/B02_shelled_box_1p5.step | ok | 1 / 11 | ok | ok | 995,595 | warn (0 / 5) | 102.6 | yes, 111 s |
| B03 | B/B03_block_tiny_fillet_chamfer.step | ok | 1 / 10 | ok | refused: mesh_too_large |  |  | 24.5 | yes, 32 s |
| B04 | B/B04_plate_pinhole_sliver.step | ok | 1 / 13 | ok | refused: mesh_too_large |  |  | 37.4 | yes, 47 s |
| B05 | B/B05_selection_fixture.step | ok | 1 / 31 | ok | ok | 93,210 | pass (0 / 0) | 13.7 | yes, 20 s |
| C01 | C/C01_stack_touching.step | ok | 2 / 12 | ok | ok | 24,978 | pass (0 / 0) | 7.9 | yes, 12 s |
| C02 | C/C02_overlap_2mm.step | ok | 2 / 12 | ok | ok | 25,114 | pass (0 / 0) | 8.2 | yes, 12 s |
| C03 | C/C03_gaps_0p05_and_0p5.step | ok | 3 / 18 | ok | ok | 14,089 | pass (0 / 0) | 7.5 | yes, 10 s |
| C04 | C/C04_groups_tie_3body.step | ok | 3 / 18 | ok | ok | 11,489 | pass (0 / 0) | 7.9 | yes, 11 s |
| C05 | C/C05_pin_in_hole_clearance.step | ok | 3 / 16 | ok | ok | 8,732 | pass (0 / 0) | 7.4 | yes, 11 s |
| D01 | D/D01_bar_format_parity.step | ok | 1 / 7 | ok | ok | 78,724 | pass (0 / 0) | 10.9 | yes, 15 s |
| D02 | D/D02_cube_in_inches.step | ok | 1 / 6 | ok | ok | 31,826 | pass (0 / 0) | 7.6 | yes, 11 s |
| D03 | D/D03_cube_in_metres.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 7.5 | yes, 11 s |
| D04 | D/D04_open_shell_box.step | refused: open_sheet |  |  |  |  |  | 0.9 | yes, 2 s |
| E01 | E/E01_bracket_hole_moved.v1.step | ok | 2 / 16 | ok | ok | 15,701 | pass (0 / 0) | 7.8 | yes, 12 s |
| E01 | E/E01_bracket_hole_moved.v2.step | ok | 2 / 16 | ok | ok | 15,588 | pass (0 / 0) | 7.7 | yes, 12 s |
| E02 | E/E02_assembly_reordered.v1.step | ok | 3 / 15 | ok | ok | 5,546 | pass (0 / 0) | 7.1 | yes, 10 s |
| E02 | E/E02_assembly_reordered.v2.step | ok | 3 / 15 | ok | ok | 5,526 | pass (0 / 0) | 7.0 | yes, 10 s |
| E03 | E/E03_bracket_mm_vs_in.v1.step | ok | 2 / 14 | ok | ok | 10,256 | pass (0 / 0) | 7.3 | yes, 10 s |
| E03 | E/E03_bracket_mm_vs_in.v2.step | ok | 2 / 14 | ok | ok | 10,187 | pass (0 / 0) | 6.8 | yes, 10 s |
| E04 | E/E04_block_fillet_added.v1.step | ok | 2 / 12 | ok | ok | 19,150 | pass (0 / 0) | 7.0 | yes, 11 s |
| E04 | E/E04_block_fillet_added.v2.step | ok | 2 / 13 | ok | ok | 18,595 | pass (0 / 0) | 7.0 | yes, 11 s |
| F01 | F/F01_self_intersecting.step | ok | 1 / 9 | ok | refused: mesher_failed |  |  | 6.5 | yes, 9 s |
| F02 | F/F02_edge_contact_nonmanifold.step | ok | 2 / 12 | ok | ok | 12,713 | pass (0 / 0) | 7.3 | yes, 10 s |
| F03 | F/F03_perforated_block_100.step | ok | 1 / 106 | ok | ok | 895,580 | warn (0 / 4) | 199.7 | no: mesh fault: engine_crashed |
| F04 | F/F04_needle_1000_to_1.step | ok | 1 / 6 | ok | ok | 12,096 | pass (0 / 0) | 9.2 | yes, 11 s |
| F05 | F/F05_corrupt_inputs.zero.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| F05 | F/F05_corrupt_inputs.truncated.step | refused: step_unreadable |  |  |  |  |  | 1.1 | yes, 2 s |
| F05 | F/F05_corrupt_inputs.png.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| D06 | D/D06_named_assembly.step | ok | 3 / 16 | ok | ok | 9,087 | fail (1 / 0) | 8.3 | yes, 10 s |
| G03 | G/G03_block_strip_faces.step | ok | 1 / 11 | ok | refused: mesh_too_large |  |  | 26.4 | yes, 27 s |
| G01 | G/G01_instanced_assembly.step | ok | 19 / 212 | ok | ok | 1,260,135 | warn (0 / 1) | 176.4 | yes, 167 s |
| G02 | G/G02_block_defeature_fixture.step | ok | 1 / 37 | ok | refused: mesh_too_large |  |  | 38.8 | yes, 37 s |
| H01 | H/H01_stepped_shaft.step | ok | 1 / 7 | ok | ok | 46,573 | pass (0 / 0) | 10.2 | yes, 11 s |
| H02 | H/H02_flange_hub_bolt_holes.step | ok | 1 / 12 | ok | ok | 23,308 | pass (0 / 0) | 10.1 | yes, 12 s |
| H03 | H/H03_l_bracket_holes_both_legs.step | ok | 1 / 11 | ok | ok | 20,726 | pass (0 / 0) | 8.3 | yes, 10 s |
| H04 | H/H04_t_bracket.step | ok | 1 / 13 | ok | ok | 21,726 | pass (0 / 0) | 8.5 | yes, 10 s |
| H05 | H/H05_ribbed_plate.step | ok | 1 / 21 | ok | ok | 63,370 | pass (0 / 0) | 11.3 | yes, 13 s |
| H06 | H/H06_tapered_ring.step | ok | 1 / 4 | ok | ok | 9,314 | pass (0 / 0) | 7.3 | yes, 10 s |
| H07 | H/H07_plate_side_boss.step | ok | 1 / 11 | ok | refused: mesh_too_large |  |  | 41.4 | yes, 41 s |
| I01 | I/I01_block_knife_edge.step | ok | 1 / 7 | ok | refused: mesh_too_large |  |  | 26.2 | yes, 28 s |
| I02 | I/I02_overlapping_faces.step | ok | 1 / 8 | ok | refused: mesher_failed |  |  | 6.2 | yes, 9 s |
| J01 | J/J01_enclosure_lip_holes.step | ok | 1 / 18 | ok | refused: mesh_too_large |  |  | 38.2 | yes, 42 s |
| J02 | J/J02_ribbed_bracket_holes.step | ok | 1 / 17 | ok | ok | 211,499 | pass (0 / 0) | 22.7 | yes, 28 s |
| J03 | J/J03_tube_end_plate.step | ok | 1 / 5 | ok | refused: mesh_too_large |  |  | 71.7 | yes, 88 s |
| J07 | J/J07_bolted_flange_pair.step | ok | 36 / 259 | ok | ok | 1,647,097 | warn (0 / 2) | 235.5 | no: mesh fault: engine_crashed |
| J04 | J/J04_stepped_tapered_plate.step | ok | 1 / 11 | ok | refused: mesh_too_large |  |  | 41.0 | yes, 46 s |
| J05 | J/J05_hopper_collar.step | ok | 1 / 14 | ok | refused: mesh_too_large |  |  | 55.4 | yes, 59 s |
| J06 | J/J06_plate_frame_boss.step | ok | 3 / 18 | ok | ok | 181,247 | warn (0 / 1) | 22.2 | yes, 27 s |

## Pilot models, through the adapter

62 files: 51 imported, 51 prepared, 12 meshed (verdicts: pass 1, warn 11); 5266 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s |
|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller_gmn50.step | ok | 1 / 739 | ok | fault: topology_mismatch |  |  | 121.7 |
| krc_actuator | krc_actuator.step | time limit |  |  |  |  |  | 600.2 |
| chess_clock | chess_clock.step | ok | 2 / 154 | ok | refused: mesh_too_large |  |  | 99.2 |
| knight | knight.step | ok | 1 / 28 | ok | fault: handover_mismatch |  |  | 143.3 |
| foxtrot_abstract_pca | foxtrot_abstract_pca.step | ok | 2 / 9 | ok | ok | 1,031,468 | warn (0 / 1) | 151.1 |
| foxtrot_cube_hole | foxtrot_cube_hole.step | ok | 1 / 7 | ok | fault: topology_mismatch |  |  | 6.2 |
| heatsink_w50_l100 | heatsink_w50_l100.step | ok | 13 / 78 | ok | ok | 1,306,489 | warn (0 / 4) | 141.3 |
| gt2_pulley_20t | gt2_pulley_20t.step | ok | 3 / 10 | ok | ok | 193,838 | warn (0 / 1) | 24.3 |
| chess_bishop | chess_bishop.step | ok | 1 / 28 | ok | fault: topology_mismatch |  |  | 45.4 |
| chess_king | chess_king.step | ok | 1 / 33 | ok | fault: topology_mismatch |  |  | 24.3 |
| chess_pawn | chess_pawn.step | ok | 1 / 21 | ok | refused: mesh_too_large |  |  | 70.9 |
| chess_rook | chess_rook.step | ok | 1 / 41 | ok | fault: topology_mismatch |  |  | 16.7 |
| foxtrot_cuboid | foxtrot_cuboid.step | ok | 1 / 6 | ok | ok | 18,822 | pass (0 / 0) | 8.7 |
| so101_base | so101_base.step | ok | 1 / 572 | ok | fault: topology_mismatch |  |  | 42.8 |
| so101_base_motor_holder | so101_base_motor_holder.step | ok | 1 / 173 | ok | fault: topology_mismatch |  |  | 42.9 |
| so101_moving_jaw | so101_moving_jaw.step | ok | 1 / 189 | ok | fault: topology_mismatch |  |  | 65.2 |
| so101_wrist_roll_follower | so101_wrist_roll_follower.step | ok | 1 / 237 | ok | fault: topology_mismatch |  |  | 87.2 |
| so101_handle | so101_handle.step | ok | 1 / 34 | ok | fault: topology_mismatch |  |  | 56.4 |
| so101_trigger | so101_trigger.step | ok | 1 / 83 | ok | fault: topology_mismatch |  |  | 22.2 |
| so101_wrist_roll_leader | so101_wrist_roll_leader.step | ok | 1 / 178 | ok | fault: topology_mismatch |  |  | 21.9 |
| so101_motor_holder_base | so101_motor_holder_base.step | ok | 1 / 204 | ok | fault: topology_mismatch |  |  | 28.1 |
| so101_motor_holder_wrist | so101_motor_holder_wrist.step | ok | 1 / 182 | ok | fault: topology_mismatch |  |  | 34.0 |
| so101_rotation_pitch | so101_rotation_pitch.step | ok | 1 / 229 | ok | refused: mesh_too_large |  |  | 136.8 |
| so101_assembly | so101_assembly.step | fault: handover_mismatch |  |  |  |  |  | 38.4 |
| so101_seeed_plate | so101_seeed_plate.step | ok | 1 / 37 | ok | ok | 592,069 | warn (0 / 5) | 71.2 |
| so101_under_arm | so101_under_arm.step | ok | 1 / 295 | ok | fault: topology_mismatch |  |  | 54.7 |
| so101_upper_arm | so101_upper_arm.step | ok | 1 / 326 | ok | fault: topology_mismatch |  |  | 28.7 |
| so101_waveshare_plate | so101_waveshare_plate.step | ok | 1 / 37 | ok | ok | 32,948 | warn (0 / 2) | 13.4 |
| so101_wrist_roll_pitch | so101_wrist_roll_pitch.step | fault: handover_mismatch |  |  |  |  |  | 3.0 |
| so_4040_base_mount | so_4040_base_mount.step | ok | 1 / 178 | ok | fault: topology_mismatch |  |  | 44.6 |
| so_camera_wrist_mount | so_camera_wrist_mount.step | ok | 1 / 52 | ok | ok | 209,649 | warn (0 / 5) | 44.1 |
| so_d405_holder | so_d405_holder.step | ok | 1 / 286 | ok | fault: topology_mismatch |  |  | 72.2 |
| so_plug_camera_mount | so_plug_camera_mount.step | ok | 1 / 125 | ok | fault: topology_mismatch |  |  | 46.0 |
| odri_pulley_center | odri_pulley_center.step | refused: unit_unreadable |  |  |  |  |  | 0.0 |
| odri_pulley_motor | odri_pulley_motor.step | refused: unit_unreadable |  |  |  |  |  | 0.0 |
| odri_biped_6dof | odri_biped_6dof.step | refused: unit_unreadable |  |  |  |  |  | 4.7 |
| odri_foot_structure | odri_foot_structure.step | refused: unit_unreadable |  |  |  |  |  | 0.1 |
| odri_lower_leg_base | odri_lower_leg_base.step | refused: unit_unreadable |  |  |  |  |  | 0.2 |
| odri_lower_leg_fork | odri_lower_leg_fork.step | refused: unit_unreadable |  |  |  |  |  | 0.1 |
| fc_duct_circular_reduction | fc_duct_circular_reduction.step | ok | 2 / 16 | ok | refused: mesh_too_large |  |  | 309.0 |
| fc_duct_circular_bend_reduction | fc_duct_circular_bend_reduction.step | ok | 4 / 16 | ok | refused: mesh_too_large |  |  | 189.4 |
| fc_duct_chamfered_rect_bend | fc_duct_chamfered_rect_bend.step | ok | 2 / 52 | ok | refused: mesh_too_large |  |  | 218.2 |
| fc_duct_extended_rect_bend | fc_duct_extended_rect_bend.step | ok | 4 / 76 | ok | fault: topology_mismatch |  |  | 15.1 |
| fc_duct_radius_elbow_transition | fc_duct_radius_elbow_transition.step | ok | 3 / 49 | ok | refused: mesh_too_large |  |  | 224.2 |
| fc_duct_rect_reduction | fc_duct_rect_reduction.step | ok | 4 / 52 | ok | refused: mesh_too_large |  |  | 146.9 |
| fc_duct_rect_circular_bend | fc_duct_rect_circular_bend.step | fault: handover_mismatch |  |  |  |  |  | 1.1 |
| fc_duct_square_round_transition | fc_duct_square_round_transition.step | fault: handover_mismatch |  |  |  |  |  | 2.2 |
| fc_flange_dn15_fig130 | fc_flange_dn15_fig130.step | ok | 1 / 10 | ok | fault: topology_mismatch |  |  | 7.9 |
| fc_flange_dn15_stamped | fc_flange_dn15_stamped.step | ok | 1 / 19 | ok | ok | 417,168 | warn (0 / 1) | 93.8 |
| fc_pvc_elbow_32 | fc_pvc_elbow_32.step | ok | 1 / 22 | ok | ok | 448,957 | warn (0 / 2) | 93.6 |
| fc_pvc_tee_32 | fc_pvc_tee_32.step | ok | 1 / 25 | ok | fault: topology_mismatch |  |  | 8.4 |
| fc_water_tank_500l_flat | fc_water_tank_500l_flat.step | ok | 1 / 30 | ok | ok | 370,201 | warn (0 / 1) | 42.5 |
| fc_water_tank_500l | fc_water_tank_500l.step | ok | 1 / 13 | ok | refused: mesh_too_large |  |  | 42.2 |
| fc_racor | fc_racor.step | ok | 1 / 37 | ok | fault: topology_mismatch |  |  | 29.3 |
| fc_corner_bracket_2020 | fc_corner_bracket_2020.step | ok | 1 / 40 | ok | ok | 153,632 | warn (0 / 1) | 24.6 |
| fc_kfl08 | fc_kfl08.step | ok | 35 / 324 | ok | fault: topology_mismatch |  |  | 382.0 |
| fc_kp08 | fc_kp08.step | ok | 35 / 332 | ok | fault: topology_mismatch |  |  | 312.7 |
| fc_shf08 | fc_shf08.step | ok | 1 / 31 | ok | ok | 595,409 | warn (0 / 7) | 71.9 |
| fc_sk08 | fc_sk08.step | ok | 1 / 23 | ok | refused: mesh_too_large |  |  | 91.0 |
| fc_blower_50 | fc_blower_50.step | ok | 2 / 186 | ok | refused: mesh_too_large |  |  | 197.3 |
| fc_fan_40 | fc_fan_40.step | ok | 1 / 172 | ok | refused: mesh_too_large |  |  | 206.3 |
| fc_fan_50 | fc_fan_50.step | ok | 2 / 93 | ok | refused: mesh_too_large |  |  | 144.2 |

## Pilot models, the engine alone (its own deck, CalculiX)

48 of 62 models solvable (77.4 %): 62 imported, 48 meshed, 48 decks valid

| Model | Category | Import | Mesh | Verdict | Elements | Deck | CalculiX | Solvable | Time s | Why not |
|---|---|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller | yes | yes | warn | 42,224 | yes | yes | yes | 40.3 |  |
| krc_actuator | bolted_assembly | yes | no |  |  | no | no | no | 190.7 | mesh: Body 'ボード (4)' (volume 171) estimated at 1,611,217 tetrahedra (2,336,264 nodes) exceeds the per-part element cap of 500,000 tetrahedra (725,000 nodes). Its smal |
| chess_clock | general | yes | yes | warn | 10,664 | yes | yes | yes | 5.4 |  |
| knight | general | yes | yes | warn | 29,029 | yes | yes | yes | 23.7 |  |
| foxtrot_abstract_pca | general | yes | yes | pass | 3,687 | yes | yes | yes | 1.6 |  |
| foxtrot_cube_hole | general | yes | yes | pass | 20,743 | yes | yes | yes | 9.3 |  |
| heatsink_w50_l100 | general | yes | yes | warn | 23,502 | yes | yes | yes | 8.3 |  |
| gt2_pulley_20t | general | yes | yes | pass | 15,650 | yes | yes | yes | 6.5 |  |
| chess_bishop | general | yes | no |  |  | no | no | no | 11.4 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 8 surface 17 |
| chess_king | general | yes | yes | warn | 51,507 | yes | yes | yes | 35.1 |  |
| chess_pawn | general | yes | yes | warn | 26,900 | yes | yes | yes | 17.4 |  |
| chess_rook | general | yes | yes | warn | 44,128 | yes | yes | yes | 49.9 |  |
| foxtrot_cuboid | general | yes | yes | pass | 17,264 | yes | yes | yes | 7.4 |  |
| so101_base | general | yes | yes | warn | 82,790 | yes | yes | yes | 37.6 |  |
| so101_base_motor_holder | bracket | yes | yes | warn | 172,087 | yes | yes | yes | 94.6 |  |
| so101_moving_jaw | general | yes | no |  |  | no | no | no | 9.2 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| so101_wrist_roll_follower | general | yes | yes | warn | 139,211 | yes | yes | yes | 215.5 |  |
| so101_handle | general | yes | no |  |  | no | no | no | 6.0 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_trigger | general | yes | yes | warn | 28,176 | yes | yes | yes | 10.9 |  |
| so101_wrist_roll_leader | general | yes | no |  |  | no | no | no | 5.7 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_motor_holder_base | bracket | yes | yes | warn | 67,853 | yes | yes | yes | 32.0 |  |
| so101_motor_holder_wrist | bracket | yes | yes | warn | 73,239 | yes | yes | yes | 28.6 |  |
| so101_rotation_pitch | general | yes | yes | warn | 52,779 | yes | yes | yes | 27.6 |  |
| so101_assembly | bolted_assembly | yes | no |  |  | no | no | no | 308.7 | mesh: Volume meshing failed: The 1D mesh seems not to be forming a closed loop |
| so101_seeed_plate | bracket | yes | yes | warn | 16,444 | yes | yes | yes | 5.1 |  |
| so101_under_arm | general | yes | yes | warn | 42,434 | yes | yes | yes | 21.7 |  |
| so101_upper_arm | general | yes | yes | warn | 45,190 | yes | yes | yes | 21.0 |  |
| so101_waveshare_plate | bracket | yes | yes | warn | 9,851 | yes | yes | yes | 3.6 |  |
| so101_wrist_roll_pitch | general | yes | yes | warn | 16,037 | yes | yes | yes | 23.6 |  |
| so_4040_base_mount | bracket | yes | yes | warn | 131,626 | yes | yes | yes | 69.8 |  |
| so_camera_wrist_mount | bracket | yes | yes | pass | 71,095 | yes | yes | yes | 39.2 |  |
| so_d405_holder | bracket | yes | yes | warn | 153,483 | yes | yes | yes | 155.1 |  |
| so_plug_camera_mount | bracket | yes | yes | warn | 114,686 | yes | yes | yes | 52.6 |  |
| odri_pulley_center | general | yes | yes | warn | 103,627 | yes | yes | yes | 55.5 |  |
| odri_pulley_motor | general | yes | yes | pass | 26,080 | yes | yes | yes | 13.7 |  |
| odri_biped_6dof | bolted_assembly | yes | no |  |  | no | no | no | 336.6 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 5821 surface 5854 |
| odri_foot_structure | general | yes | yes | warn | 101,522 | yes | yes | yes | 68.7 |  |
| odri_lower_leg_base | general | yes | yes | warn | 115,530 | yes | yes | yes | 79.1 |  |
| odri_lower_leg_fork | general | yes | yes | warn | 29,147 | yes | yes | yes | 14.1 |  |
| fc_duct_circular_reduction | sheet_metal | yes | yes | warn | 15,151 | yes | yes | yes | 12.2 |  |
| fc_duct_circular_bend_reduction | sheet_metal | yes | no |  |  | no | no | no | 7.4 | mesh: no result (exit code -11): exit code -11 |
| fc_duct_chamfered_rect_bend | sheet_metal | yes | yes | warn | 20,452 | yes | yes | yes | 12.9 |  |
| fc_duct_extended_rect_bend | sheet_metal | yes | no |  |  | no | no | no | 5.9 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_radius_elbow_transition | sheet_metal | yes | no |  |  | no | no | no | 36.7 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_rect_reduction | sheet_metal | yes | yes | warn | 17,931 | yes | yes | yes | 11.9 |  |
| fc_duct_rect_circular_bend | sheet_metal | yes | yes | warn | 717 | yes | yes | yes | 1.8 |  |
| fc_duct_square_round_transition | sheet_metal | yes | no |  |  | no | no | no | 37.3 | mesh: no result (exit code -11): exit code -11 |
| fc_flange_dn15_fig130 | pressure | yes | yes | pass | 8,397 | yes | yes | yes | 3.6 |  |
| fc_flange_dn15_stamped | pressure | yes | yes | warn | 121,441 | yes | yes | yes | 64.1 |  |
| fc_pvc_elbow_32 | pressure | yes | yes | warn | 96,154 | yes | yes | yes | 51.7 |  |
| fc_pvc_tee_32 | pressure | yes | yes | pass | 8,504 | yes | yes | yes | 3.7 |  |
| fc_water_tank_500l_flat | pressure | yes | yes | warn | 11,647 | yes | yes | yes | 5.6 |  |
| fc_water_tank_500l | pressure | yes | yes | warn | 32,991 | yes | yes | yes | 28.1 |  |
| fc_racor | pressure | yes | no |  |  | no | no | no | 3.5 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_corner_bracket_2020 | casting | yes | yes | pass | 13,246 | yes | yes | yes | 6.1 |  |
| fc_kfl08 | casting | yes | no |  |  | no | no | no | 119.5 | mesh: Volume meshing failed: Embedded edge node 750 is on the seam edge of surface 341 and no appropriate point could be found! |
| fc_kp08 | casting | yes | no |  |  | no | no | no | 388.6 | mesh: no result (exit code -11): Warning : 160 elements remain invalid in surface 49 |
| fc_shf08 | casting | yes | yes | warn | 10,916 | yes | yes | yes | 4.9 |  |
| fc_sk08 | casting | yes | yes | pass | 10,462 | yes | yes | yes | 4.1 |  |
| fc_blower_50 | impeller | yes | yes | warn | 67,409 | yes | yes | yes | 61.7 |  |
| fc_fan_40 | impeller | yes | yes | warn | 16,795 | yes | yes | yes | 9.1 |  |
| fc_fan_50 | impeller | yes | yes | warn | 21,657 | yes | yes | yes | 17.2 |  |
