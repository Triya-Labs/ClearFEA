# Engine corpus tier: the baseline

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49035722905.

## Engine corpus, through the adapter

55 files: 51 imported, 51 prepared, 44 meshed (verdicts: pass 31, warn 12, fail 1); 882 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s | Light lane |
|---|---|---|---|---|---|---|---|---|---|
| A01 | A/A01_cube_100.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 9.5 | yes, 12 s |
| A02 | A/A02_cylinder_r25_h100.step | ok | 1 / 3 | ok | ok | 17,699 | pass (0 / 0) | 8.7 | yes, 11 s |
| A03 | A/A03_sphere_r50.step | ok | 1 / 1 | ok | ok | 16,814 | pass (0 / 0) | 8.8 | yes, 11 s |
| A04 | A/A04_tube_ri20_ro25_l200.step | ok | 1 / 4 | ok | ok | 8,180 | pass (0 / 0) | 8.9 | yes, 11 s |
| A05 | A/A05_torus_R60_r10.step | ok | 1 / 1 | ok | ok | 2,151 | pass (0 / 0) | 8.9 | yes, 11 s |
| A06 | A/A06_cantilever_200x20x20.step | ok | 1 / 6 | ok | ok | 2,051 | pass (0 / 0) | 7.9 | yes, 10 s |
| B01 | B/B01_thin_plate_1mm_slot.step | ok | 1 / 11 | ok | ok | 68,304 | warn (0 / 27) | 14.6 | yes, 17 s |
| B02 | B/B02_shelled_box_1p5.step | ok | 1 / 11 | ok | ok | 49,559 | warn (0 / 16) | 12.3 | yes, 14 s |
| B03 | B/B03_block_tiny_fillet_chamfer.step | ok | 1 / 10 | ok | refused: mesh_too_large |  |  | 31.1 | yes, 33 s |
| B04 | B/B04_plate_pinhole_sliver.step | ok | 1 / 13 | ok | refused: mesh_too_large |  |  | 43.0 | yes, 46 s |
| B05 | B/B05_selection_fixture.step | ok | 1 / 31 | ok | ok | 26,006 | pass (0 / 0) | 11.6 | yes, 14 s |
| C01 | C/C01_stack_touching.step | ok | 2 / 12 | ok | ok | 24,978 | pass (0 / 0) | 9.7 | yes, 12 s |
| C02 | C/C02_overlap_2mm.step | ok | 2 / 12 | ok | ok | 25,114 | pass (0 / 0) | 9.8 | yes, 12 s |
| C03 | C/C03_gaps_0p05_and_0p5.step | ok | 3 / 18 | ok | ok | 14,089 | pass (0 / 0) | 8.9 | yes, 11 s |
| C04 | C/C04_groups_tie_3body.step | ok | 3 / 18 | ok | ok | 8,507 | pass (0 / 0) | 8.9 | yes, 11 s |
| C05 | C/C05_pin_in_hole_clearance.step | ok | 3 / 16 | ok | ok | 8,732 | pass (0 / 0) | 8.6 | yes, 11 s |
| D01 | D/D01_bar_format_parity.step | ok | 1 / 7 | ok | ok | 3,842 | pass (0 / 0) | 8.0 | yes, 10 s |
| D02 | D/D02_cube_in_inches.step | ok | 1 / 6 | ok | ok | 31,826 | pass (0 / 0) | 9.4 | yes, 12 s |
| D03 | D/D03_cube_in_metres.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 9.4 | yes, 11 s |
| D04 | D/D04_open_shell_box.step | refused: open_sheet |  |  |  |  |  | 1.2 | yes, 2 s |
| E01 | E/E01_bracket_hole_moved.v1.step | ok | 2 / 16 | ok | ok | 5,665 | pass (0 / 0) | 8.8 | yes, 10 s |
| E01 | E/E01_bracket_hole_moved.v2.step | ok | 2 / 16 | ok | ok | 5,666 | pass (0 / 0) | 8.6 | yes, 10 s |
| E02 | E/E02_assembly_reordered.v1.step | ok | 3 / 15 | ok | ok | 5,516 | pass (0 / 0) | 8.3 | yes, 10 s |
| E02 | E/E02_assembly_reordered.v2.step | ok | 3 / 15 | ok | ok | 5,481 | pass (0 / 0) | 8.3 | yes, 10 s |
| E03 | E/E03_bracket_mm_vs_in.v1.step | ok | 2 / 14 | ok | ok | 5,753 | pass (0 / 0) | 8.5 | yes, 10 s |
| E03 | E/E03_bracket_mm_vs_in.v2.step | ok | 2 / 14 | ok | ok | 5,657 | pass (0 / 0) | 8.3 | yes, 10 s |
| E04 | E/E04_block_fillet_added.v1.step | ok | 2 / 12 | ok | ok | 19,150 | pass (0 / 0) | 8.9 | yes, 10 s |
| E04 | E/E04_block_fillet_added.v2.step | ok | 2 / 13 | ok | ok | 18,595 | pass (0 / 0) | 9.0 | yes, 10 s |
| F01 | F/F01_self_intersecting.step | ok | 1 / 9 | ok | refused: mesher_failed |  |  | 7.9 | yes, 9 s |
| F02 | F/F02_edge_contact_nonmanifold.step | ok | 2 / 12 | ok | ok | 12,713 | pass (0 / 0) | 8.8 | yes, 10 s |
| F03 | F/F03_perforated_block_100.step | ok | 1 / 106 | ok | ok | 809,553 | warn (0 / 44) | 189.7 | yes, 172 s |
| F04 | F/F04_needle_1000_to_1.step | ok | 1 / 6 | ok | ok | 12,096 | pass (0 / 0) | 9.5 | yes, 10 s |
| F05 | F/F05_corrupt_inputs.zero.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| F05 | F/F05_corrupt_inputs.truncated.step | refused: step_unreadable |  |  |  |  |  | 1.1 | yes, 2 s |
| F05 | F/F05_corrupt_inputs.png.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| D06 | D/D06_named_assembly.step | ok | 3 / 16 | ok | ok | 2,979 | fail (1 / 0) | 8.3 | yes, 10 s |
| G03 | G/G03_block_strip_faces.step | ok | 1 / 11 | ok | refused: mesh_too_large |  |  | 27.2 | yes, 27 s |
| G01 | G/G01_instanced_assembly.step | ok | 19 / 212 | ok | ok | 62,522 | warn (0 / 5) | 27.7 | yes, 32 s |
| G02 | G/G02_block_defeature_fixture.step | ok | 1 / 37 | ok | refused: mesh_too_large |  |  | 42.8 | yes, 42 s |
| H01 | H/H01_stepped_shaft.step | ok | 1 / 7 | ok | ok | 5,101 | pass (0 / 0) | 8.3 | yes, 10 s |
| H02 | H/H02_flange_hub_bolt_holes.step | ok | 1 / 12 | ok | ok | 12,309 | warn (0 / 1) | 9.7 | yes, 12 s |
| H03 | H/H03_l_bracket_holes_both_legs.step | ok | 1 / 11 | ok | ok | 8,084 | pass (0 / 0) | 8.7 | yes, 10 s |
| H04 | H/H04_t_bracket.step | ok | 1 / 13 | ok | ok | 7,590 | pass (0 / 0) | 8.7 | yes, 11 s |
| H05 | H/H05_ribbed_plate.step | ok | 1 / 21 | ok | ok | 5,226 | warn (0 / 7) | 8.6 | yes, 10 s |
| H06 | H/H06_tapered_ring.step | ok | 1 / 4 | ok | ok | 9,314 | pass (0 / 0) | 8.2 | yes, 10 s |
| H07 | H/H07_plate_side_boss.step | ok | 1 / 11 | ok | ok | 51,534 | pass (0 / 0) | 11.9 | yes, 14 s |
| I01 | I/I01_block_knife_edge.step | ok | 1 / 7 | ok | refused: mesh_too_large |  |  | 29.5 | yes, 31 s |
| I02 | I/I02_overlapping_faces.step | ok | 1 / 8 | ok | refused: mesher_failed |  |  | 7.6 | yes, 10 s |
| J01 | J/J01_enclosure_lip_holes.step | ok | 1 / 18 | ok | ok | 94,180 | warn (0 / 6) | 18.4 | yes, 19 s |
| J02 | J/J02_ribbed_bracket_holes.step | ok | 1 / 17 | ok | ok | 12,599 | warn (0 / 5) | 9.7 | yes, 11 s |
| J03 | J/J03_tube_end_plate.step | ok | 1 / 5 | ok | ok | 123,781 | warn (0 / 8) | 24.4 | yes, 24 s |
| J07 | J/J07_bolted_flange_pair.step | ok | 36 / 259 | ok | ok | 98,060 | warn (0 / 58) | 48.6 | yes, 52 s |
| J04 | J/J04_stepped_tapered_plate.step | ok | 1 / 11 | ok | ok | 190,817 | pass (0 / 0) | 26.4 | yes, 26 s |
| J05 | J/J05_hopper_collar.step | ok | 1 / 14 | ok | ok | 53,524 | warn (0 / 6) | 13.2 | yes, 14 s |
| J06 | J/J06_plate_frame_boss.step | ok | 3 / 18 | ok | ok | 10,846 | warn (0 / 2) | 9.1 | yes, 10 s |

## Pilot models, through the adapter

62 files: 56 imported, 56 prepared, 42 meshed (verdicts: pass 3, warn 24, fail 15); 6851 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s |
|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller_gmn50.step | ok | 1 / 739 | ok | refused: mesh_too_large |  |  | 351.3 |
| krc_actuator | krc_actuator.step | time limit |  |  |  |  |  | 600.3 |
| chess_clock | chess_clock.step | ok | 2 / 154 | ok | refused: mesh_too_large |  |  | 128.0 |
| knight | knight.step | ok | 1 / 28 | ok | ok | 94,085 | fail (58 / 166) | 75.4 |
| foxtrot_abstract_pca | foxtrot_abstract_pca.step | ok | 2 / 9 | ok | ok | 51,273 | warn (0 / 37) | 12.5 |
| foxtrot_cube_hole | foxtrot_cube_hole.step | ok | 1 / 7 | ok | ok | 21,669 | pass (0 / 0) | 9.0 |
| heatsink_w50_l100 | heatsink_w50_l100.step | ok | 13 / 78 | ok | ok | 70,244 | warn (0 / 22) | 20.3 |
| gt2_pulley_20t | gt2_pulley_20t.step | ok | 3 / 10 | ok | ok | 16,336 | warn (0 / 2) | 10.5 |
| chess_bishop | chess_bishop.step | ok | 1 / 28 | ok | refused: mesh_too_large |  |  | 117.8 |
| chess_king | chess_king.step | ok | 1 / 33 | ok | ok | 88,015 | fail (32 / 31) | 40.9 |
| chess_pawn | chess_pawn.step | ok | 1 / 21 | ok | ok | 69,246 | fail (109 / 136) | 43.2 |
| chess_rook | chess_rook.step | ok | 1 / 41 | ok | ok | 37,437 | fail (33 / 84) | 25.2 |
| foxtrot_cuboid | foxtrot_cuboid.step | ok | 1 / 6 | ok | ok | 18,822 | pass (0 / 0) | 8.6 |
| so101_base | so101_base.step | ok | 1 / 572 | ok | refused: mesh_too_large |  |  | 290.7 |
| so101_base_motor_holder | so101_base_motor_holder.step | ok | 1 / 173 | ok | ok | 736,119 | fail (84 / 109) | 140.0 |
| so101_moving_jaw | so101_moving_jaw.step | ok | 1 / 189 | ok | ok | 285,566 | fail (4 / 217) | 186.9 |
| so101_wrist_roll_follower | so101_wrist_roll_follower.step | ok | 1 / 237 | ok | ok | 372,721 | fail (7 / 286) | 247.2 |
| so101_handle | so101_handle.step | ok | 1 / 34 | ok | ok | 49,050 | warn (0 / 23) | 69.6 |
| so101_trigger | so101_trigger.step | ok | 1 / 83 | ok | ok | 52,092 | fail (2 / 21) | 49.8 |
| so101_wrist_roll_leader | so101_wrist_roll_leader.step | ok | 1 / 178 | ok | ok | 261,544 | warn (0 / 225) | 61.8 |
| so101_motor_holder_base | so101_motor_holder_base.step | ok | 1 / 204 | ok | refused: mesh_too_large |  |  | 98.5 |
| so101_motor_holder_wrist | so101_motor_holder_wrist.step | ok | 1 / 182 | ok | ok | 902,488 | fail (37 / 216) | 153.8 |
| so101_rotation_pitch | so101_rotation_pitch.step | ok | 1 / 229 | ok | ok | 331,848 | fail (30 / 184) | 78.1 |
| so101_assembly | so101_assembly.step | fault: handover_mismatch |  |  |  |  |  | 38.7 |
| so101_seeed_plate | so101_seeed_plate.step | ok | 1 / 37 | ok | ok | 32,744 | warn (0 / 5) | 15.1 |
| so101_under_arm | so101_under_arm.step | ok | 1 / 295 | ok | ok | 262,424 | fail (91 / 172) | 104.0 |
| so101_upper_arm | so101_upper_arm.step | ok | 1 / 326 | ok | ok | 531,772 | fail (19 / 61) | 115.8 |
| so101_waveshare_plate | so101_waveshare_plate.step | ok | 1 / 37 | ok | ok | 9,599 | warn (0 / 4) | 11.4 |
| so101_wrist_roll_pitch | so101_wrist_roll_pitch.step | fault: handover_mismatch |  |  |  |  |  | 2.9 |
| so_4040_base_mount | so_4040_base_mount.step | ok | 1 / 178 | ok | refused: mesher_failed |  |  | 61.0 |
| so_camera_wrist_mount | so_camera_wrist_mount.step | ok | 1 / 52 | ok | ok | 74,543 | warn (0 / 3) | 26.0 |
| so_d405_holder | so_d405_holder.step | ok | 1 / 286 | ok | ok | 503,485 | warn (0 / 275) | 210.2 |
| so_plug_camera_mount | so_plug_camera_mount.step | ok | 1 / 125 | ok | ok | 701,354 | fail (58 / 131) | 134.7 |
| odri_pulley_center | odri_pulley_center.step | ok | 1 / 76 | ok | ok | 100,819 | warn (0 / 19) | 29.4 |
| odri_pulley_motor | odri_pulley_motor.step | ok | 1 / 65 | ok | ok | 26,357 | warn (0 / 2) | 15.4 |
| odri_biped_6dof | odri_biped_6dof.step | fault: handover_mismatch |  |  |  |  |  | 80.4 |
| odri_foot_structure | odri_foot_structure.step | ok | 1 / 237 | ok | fault: handover_mismatch |  |  | 78.2 |
| odri_lower_leg_base | odri_lower_leg_base.step | ok | 1 / 329 | ok | ok | 264,416 | fail (37 / 386) | 194.0 |
| odri_lower_leg_fork | odri_lower_leg_fork.step | ok | 1 / 118 | ok | ok | 34,229 | fail (5 / 20) | 39.1 |
| fc_duct_circular_reduction | fc_duct_circular_reduction.step | ok | 2 / 16 | ok | refused: mesh_too_large |  |  | 199.2 |
| fc_duct_circular_bend_reduction | fc_duct_circular_bend_reduction.step | ok | 4 / 16 | ok | refused: mesh_too_large |  |  | 172.9 |
| fc_duct_chamfered_rect_bend | fc_duct_chamfered_rect_bend.step | ok | 2 / 52 | ok | refused: mesh_too_large |  |  | 95.8 |
| fc_duct_extended_rect_bend | fc_duct_extended_rect_bend.step | ok | 4 / 76 | ok | refused: mesh_too_large |  |  | 155.0 |
| fc_duct_radius_elbow_transition | fc_duct_radius_elbow_transition.step | ok | 3 / 49 | ok | refused: mesh_too_large |  |  | 223.7 |
| fc_duct_rect_reduction | fc_duct_rect_reduction.step | ok | 4 / 52 | ok | refused: mesh_too_large |  |  | 110.1 |
| fc_duct_rect_circular_bend | fc_duct_rect_circular_bend.step | fault: handover_mismatch |  |  |  |  |  | 1.2 |
| fc_duct_square_round_transition | fc_duct_square_round_transition.step | fault: handover_mismatch |  |  |  |  |  | 2.3 |
| fc_flange_dn15_fig130 | fc_flange_dn15_fig130.step | ok | 1 / 10 | ok | ok | 10,237 | warn (0 / 1) | 11.3 |
| fc_flange_dn15_stamped | fc_flange_dn15_stamped.step | ok | 1 / 19 | ok | ok | 190,977 | warn (0 / 13) | 74.5 |
| fc_pvc_elbow_32 | fc_pvc_elbow_32.step | ok | 1 / 22 | ok | ok | 144,464 | warn (0 / 5) | 63.0 |
| fc_pvc_tee_32 | fc_pvc_tee_32.step | ok | 1 / 25 | ok | ok | 88,229 | warn (0 / 2) | 23.0 |
| fc_water_tank_500l_flat | fc_water_tank_500l_flat.step | ok | 1 / 30 | ok | ok | 17,879 | warn (0 / 15) | 11.0 |
| fc_water_tank_500l | fc_water_tank_500l.step | ok | 1 / 13 | ok | ok | 244,957 | warn (0 / 1) | 36.5 |
| fc_racor | fc_racor.step | ok | 1 / 37 | ok | ok | 566,629 | warn (0 / 58) | 95.3 |
| fc_corner_bracket_2020 | fc_corner_bracket_2020.step | ok | 1 / 40 | ok | ok | 13,779 | pass (0 / 0) | 12.2 |
| fc_kfl08 | fc_kfl08.step | ok | 35 / 324 | ok | ok | 803,547 | warn (0 / 203) | 563.5 |
| fc_kp08 | fc_kp08.step | ok | 35 / 332 | ok | ok | 567,552 | warn (0 / 208) | 463.6 |
| fc_shf08 | fc_shf08.step | ok | 1 / 31 | ok | ok | 36,103 | warn (0 / 55) | 13.9 |
| fc_sk08 | fc_sk08.step | ok | 1 / 23 | ok | ok | 107,794 | warn (0 / 2) | 19.4 |
| fc_blower_50 | fc_blower_50.step | ok | 2 / 186 | ok | ok | 379,510 | warn (0 / 152) | 94.0 |
| fc_fan_40 | fc_fan_40.step | ok | 1 / 172 | ok | refused: mesh_too_large |  |  | 325.4 |
| fc_fan_50 | fc_fan_50.step | ok | 2 / 93 | ok | ok | 396,681 | warn (0 / 8) | 108.5 |

## Pilot models, the engine alone (its own deck, CalculiX)

48 of 62 models solvable (77.4 %): 62 imported, 49 meshed, 48 decks valid

| Model | Category | Import | Mesh | Verdict | Elements | Deck | CalculiX | Solvable | Time s | Why not |
|---|---|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller | yes | yes | warn | 53,059 | yes | yes | yes | 59.1 |  |
| krc_actuator | bolted_assembly | yes | no |  |  | no | no | no | 188.3 | mesh: Body 'ボード (4)' (volume 171) estimated at 1,611,459 tetrahedra (2,336,615 nodes) exceeds the per-part element cap of 500,000 tetrahedra (725,000 nodes). Its smal |
| chess_clock | general | yes | yes | warn | 10,671 | yes | yes | yes | 5.8 |  |
| knight | general | yes | yes | warn | 29,270 | yes | yes | yes | 25.0 |  |
| foxtrot_abstract_pca | general | yes | yes | pass | 3,686 | yes | yes | yes | 1.6 |  |
| foxtrot_cube_hole | general | yes | yes | pass | 20,703 | yes | yes | yes | 9.7 |  |
| heatsink_w50_l100 | general | yes | yes | warn | 23,518 | yes | yes | yes | 9.3 |  |
| gt2_pulley_20t | general | yes | yes | pass | 15,626 | yes | yes | yes | 7.2 |  |
| chess_bishop | general | yes | no |  |  | no | no | no | 11.5 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 8 surface 17 |
| chess_king | general | yes | yes | warn | 51,497 | yes | yes | yes | 40.2 |  |
| chess_pawn | general | yes | yes | warn | 27,146 | yes | yes | yes | 19.4 |  |
| chess_rook | general | yes | yes | warn | 44,128 | yes | yes | yes | 58.5 |  |
| foxtrot_cuboid | general | yes | yes | pass | 17,149 | yes | yes | yes | 8.6 |  |
| so101_base | general | yes | yes | warn | 82,606 | yes | yes | yes | 41.5 |  |
| so101_base_motor_holder | bracket | yes | yes | warn | 170,609 | yes | yes | yes | 109.9 |  |
| so101_moving_jaw | general | yes | no |  |  | no | no | no | 12.3 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_wrist_roll_follower | general | yes | yes | warn | 130,980 | yes | yes | yes | 275.7 |  |
| so101_handle | general | yes | no |  |  | no | no | no | 6.9 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_trigger | general | yes | yes | warn | 28,292 | yes | yes | yes | 13.4 |  |
| so101_wrist_roll_leader | general | yes | no |  |  | no | no | no | 5.4 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| so101_motor_holder_base | bracket | yes | yes | warn | 67,780 | yes | yes | yes | 35.3 |  |
| so101_motor_holder_wrist | bracket | yes | yes | warn | 73,250 | yes | yes | yes | 33.9 |  |
| so101_rotation_pitch | general | yes | yes | warn | 52,434 | yes | yes | yes | 34.0 |  |
| so101_assembly | bolted_assembly | yes | no |  |  | no | no | no | 336.2 | mesh: Volume meshing failed: The 1D mesh seems not to be forming a closed loop |
| so101_seeed_plate | bracket | yes | yes | warn | 16,443 | yes | yes | yes | 5.6 |  |
| so101_under_arm | general | yes | yes | warn | 42,498 | yes | yes | yes | 24.5 |  |
| so101_upper_arm | general | yes | yes | warn | 45,187 | yes | yes | yes | 24.7 |  |
| so101_waveshare_plate | bracket | yes | yes | pass | 9,849 | yes | yes | yes | 4.0 |  |
| so101_wrist_roll_pitch | general | yes | yes | warn | 15,996 | yes | yes | yes | 26.6 |  |
| so_4040_base_mount | bracket | yes | yes | warn | 131,670 | yes | yes | yes | 79.8 |  |
| so_camera_wrist_mount | bracket | yes | yes | pass | 71,058 | yes | yes | yes | 49.5 |  |
| so_d405_holder | bracket | yes | yes | warn | 153,664 | yes | yes | yes | 210.9 |  |
| so_plug_camera_mount | bracket | yes | yes | warn | 114,594 | yes | yes | yes | 61.3 |  |
| odri_pulley_center | general | yes | yes | warn | 103,654 | yes | yes | yes | 74.0 |  |
| odri_pulley_motor | general | yes | yes | pass | 26,077 | yes | yes | yes | 12.9 |  |
| odri_biped_6dof | bolted_assembly | yes | no |  |  | no | no | no | 318.5 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 5821 surface 5854 |
| odri_foot_structure | general | yes | yes | warn | 101,321 | yes | yes | yes | 68.5 |  |
| odri_lower_leg_base | general | yes | yes | warn | 115,471 | yes | yes | yes | 78.0 |  |
| odri_lower_leg_fork | general | yes | yes | warn | 28,982 | yes | yes | yes | 13.4 |  |
| fc_duct_circular_reduction | sheet_metal | yes | yes | warn | 15,151 | yes | yes | yes | 11.2 |  |
| fc_duct_circular_bend_reduction | sheet_metal | yes | no |  |  | no | no | no | 6.9 | mesh: no result (exit code -11): exit code -11 |
| fc_duct_chamfered_rect_bend | sheet_metal | yes | yes | warn | 20,447 | yes | yes | yes | 13.1 |  |
| fc_duct_extended_rect_bend | sheet_metal | yes | no |  |  | no | no | no | 5.7 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_radius_elbow_transition | sheet_metal | yes | no |  |  | no | no | no | 29.9 | mesh: no result (exit code -11): Warning : Fragments - BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo |
| fc_duct_rect_reduction | sheet_metal | yes | yes | warn | 17,905 | yes | yes | yes | 11.4 |  |
| fc_duct_rect_circular_bend | sheet_metal | yes | yes | warn | 717 | yes | yes | yes | 1.7 |  |
| fc_duct_square_round_transition | sheet_metal | yes | no |  |  | no | no | no | 36.8 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_flange_dn15_fig130 | pressure | yes | yes | pass | 8,397 | yes | yes | yes | 3.4 |  |
| fc_flange_dn15_stamped | pressure | yes | yes | warn | 121,487 | yes | yes | yes | 64.7 |  |
| fc_pvc_elbow_32 | pressure | yes | yes | warn | 96,116 | yes | yes | yes | 48.0 |  |
| fc_pvc_tee_32 | pressure | yes | yes | pass | 8,504 | yes | yes | yes | 3.5 |  |
| fc_water_tank_500l_flat | pressure | yes | yes | warn | 11,647 | yes | yes | yes | 5.3 |  |
| fc_water_tank_500l | pressure | yes | yes | warn | 32,912 | yes | yes | yes | 28.4 |  |
| fc_racor | pressure | yes | no |  |  | no | no | no | 3.1 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_corner_bracket_2020 | casting | yes | yes | pass | 13,210 | yes | yes | yes | 5.6 |  |
| fc_kfl08 | casting | yes | no |  |  | no | no | no | 112.4 | mesh: Volume meshing failed: Embedded edge node 750 is on the seam edge of surface 341 and no appropriate point could be found! |
| fc_kp08 | casting | yes | yes | fail | 262,467 | no | no | no | 316.8 | deck: coincident_nodes, coincident_nodes_vs_summary |
| fc_shf08 | casting | yes | yes | warn | 10,916 | yes | yes | yes | 4.3 |  |
| fc_sk08 | casting | yes | yes | pass | 10,462 | yes | yes | yes | 3.7 |  |
| fc_blower_50 | impeller | yes | yes | warn | 67,538 | yes | yes | yes | 63.8 |  |
| fc_fan_40 | impeller | yes | yes | warn | 16,772 | yes | yes | yes | 8.0 |  |
| fc_fan_50 | impeller | yes | yes | warn | 21,597 | yes | yes | yes | 16.4 |  |
