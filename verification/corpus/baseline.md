# Engine corpus tier: the baseline

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49079071213.

## Engine corpus, through the adapter

55 files: 51 imported, 51 prepared, 49 meshed (verdicts: pass 31, warn 17, fail 1); 888 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s | Light lane |
|---|---|---|---|---|---|---|---|---|---|
| A01 | A/A01_cube_100.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 9.5 | yes, 12 s |
| A02 | A/A02_cylinder_r25_h100.step | ok | 1 / 3 | ok | ok | 17,699 | pass (0 / 0) | 8.6 | yes, 11 s |
| A03 | A/A03_sphere_r50.step | ok | 1 / 1 | ok | ok | 16,814 | pass (0 / 0) | 8.5 | yes, 10 s |
| A04 | A/A04_tube_ri20_ro25_l200.step | ok | 1 / 4 | ok | ok | 8,180 | pass (0 / 0) | 8.7 | yes, 11 s |
| A05 | A/A05_torus_R60_r10.step | ok | 1 / 1 | ok | ok | 2,151 | pass (0 / 0) | 8.6 | yes, 11 s |
| A06 | A/A06_cantilever_200x20x20.step | ok | 1 / 6 | ok | ok | 2,051 | pass (0 / 0) | 7.4 | yes, 10 s |
| B01 | B/B01_thin_plate_1mm_slot.step | ok | 1 / 11 | ok | ok | 68,304 | warn (0 / 27) | 14.5 | yes, 17 s |
| B02 | B/B02_shelled_box_1p5.step | ok | 1 / 11 | ok | ok | 49,559 | warn (0 / 16) | 12.3 | yes, 15 s |
| B03 | B/B03_block_tiny_fillet_chamfer.step | ok | 1 / 10 | ok | ok | 104,287 | warn (0 / 128) | 38.1 | yes, 41 s |
| B04 | B/B04_plate_pinhole_sliver.step | ok | 1 / 13 | ok | ok | 17,695 | warn (0 / 60) | 44.7 | yes, 47 s |
| B05 | B/B05_selection_fixture.step | ok | 1 / 31 | ok | ok | 26,006 | pass (0 / 0) | 11.8 | yes, 15 s |
| C01 | C/C01_stack_touching.step | ok | 2 / 12 | ok | ok | 24,978 | pass (0 / 0) | 9.8 | yes, 12 s |
| C02 | C/C02_overlap_2mm.step | ok | 2 / 12 | ok | ok | 25,114 | pass (0 / 0) | 9.8 | yes, 12 s |
| C03 | C/C03_gaps_0p05_and_0p5.step | ok | 3 / 18 | ok | ok | 14,089 | pass (0 / 0) | 9.0 | yes, 11 s |
| C04 | C/C04_groups_tie_3body.step | ok | 3 / 18 | ok | ok | 8,507 | pass (0 / 0) | 8.9 | yes, 11 s |
| C05 | C/C05_pin_in_hole_clearance.step | ok | 3 / 16 | ok | ok | 8,732 | pass (0 / 0) | 8.7 | yes, 11 s |
| D01 | D/D01_bar_format_parity.step | ok | 1 / 7 | ok | ok | 3,842 | pass (0 / 0) | 7.8 | yes, 10 s |
| D02 | D/D02_cube_in_inches.step | ok | 1 / 6 | ok | ok | 31,826 | pass (0 / 0) | 9.3 | yes, 12 s |
| D03 | D/D03_cube_in_metres.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 9.4 | yes, 12 s |
| D04 | D/D04_open_shell_box.step | refused: open_sheet |  |  |  |  |  | 1.1 | yes, 2 s |
| E01 | E/E01_bracket_hole_moved.v1.step | ok | 2 / 16 | ok | ok | 5,665 | pass (0 / 0) | 8.5 | yes, 11 s |
| E01 | E/E01_bracket_hole_moved.v2.step | ok | 2 / 16 | ok | ok | 5,666 | pass (0 / 0) | 8.5 | yes, 11 s |
| E02 | E/E02_assembly_reordered.v1.step | ok | 3 / 15 | ok | ok | 5,516 | pass (0 / 0) | 8.3 | yes, 11 s |
| E02 | E/E02_assembly_reordered.v2.step | ok | 3 / 15 | ok | ok | 5,481 | pass (0 / 0) | 8.5 | yes, 11 s |
| E03 | E/E03_bracket_mm_vs_in.v1.step | ok | 2 / 14 | ok | ok | 5,753 | pass (0 / 0) | 8.8 | yes, 11 s |
| E03 | E/E03_bracket_mm_vs_in.v2.step | ok | 2 / 14 | ok | ok | 5,657 | pass (0 / 0) | 8.3 | yes, 11 s |
| E04 | E/E04_block_fillet_added.v1.step | ok | 2 / 12 | ok | ok | 19,150 | pass (0 / 0) | 8.9 | yes, 11 s |
| E04 | E/E04_block_fillet_added.v2.step | ok | 2 / 13 | ok | ok | 18,595 | pass (0 / 0) | 9.0 | yes, 11 s |
| F01 | F/F01_self_intersecting.step | ok | 1 / 9 | ok | refused: mesher_failed |  |  | 7.7 | yes, 10 s |
| F02 | F/F02_edge_contact_nonmanifold.step | ok | 2 / 12 | ok | ok | 12,713 | pass (0 / 0) | 8.8 | yes, 11 s |
| F03 | F/F03_perforated_block_100.step | ok | 1 / 106 | ok | ok | 809,553 | warn (0 / 44) | 171.9 | yes, 187 s |
| F04 | F/F04_needle_1000_to_1.step | ok | 1 / 6 | ok | ok | 12,096 | pass (0 / 0) | 9.3 | yes, 12 s |
| F05 | F/F05_corrupt_inputs.zero.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| F05 | F/F05_corrupt_inputs.truncated.step | refused: step_unreadable |  |  |  |  |  | 1.0 | yes, 2 s |
| F05 | F/F05_corrupt_inputs.png.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| D06 | D/D06_named_assembly.step | ok | 3 / 16 | ok | ok | 2,979 | fail (1 / 0) | 8.1 | yes, 11 s |
| G03 | G/G03_block_strip_faces.step | ok | 1 / 11 | ok | ok | 12,683 | warn (0 / 106) | 30.9 | yes, 35 s |
| G01 | G/G01_instanced_assembly.step | ok | 19 / 212 | ok | ok | 62,522 | warn (0 / 5) | 30.9 | yes, 40 s |
| G02 | G/G02_block_defeature_fixture.step | ok | 1 / 37 | ok | ok | 99,806 | warn (0 / 7) | 47.9 | yes, 57 s |
| H01 | H/H01_stepped_shaft.step | ok | 1 / 7 | ok | ok | 5,101 | pass (0 / 0) | 8.0 | yes, 11 s |
| H02 | H/H02_flange_hub_bolt_holes.step | ok | 1 / 12 | ok | ok | 12,309 | warn (0 / 1) | 9.8 | yes, 13 s |
| H03 | H/H03_l_bracket_holes_both_legs.step | ok | 1 / 11 | ok | ok | 8,084 | pass (0 / 0) | 8.7 | yes, 12 s |
| H04 | H/H04_t_bracket.step | ok | 1 / 13 | ok | ok | 7,590 | pass (0 / 0) | 8.6 | yes, 13 s |
| H05 | H/H05_ribbed_plate.step | ok | 1 / 21 | ok | ok | 5,226 | warn (0 / 7) | 8.7 | yes, 12 s |
| H06 | H/H06_tapered_ring.step | ok | 1 / 4 | ok | ok | 9,314 | pass (0 / 0) | 8.1 | yes, 12 s |
| H07 | H/H07_plate_side_boss.step | ok | 1 / 11 | ok | ok | 51,534 | pass (0 / 0) | 11.7 | yes, 16 s |
| I01 | I/I01_block_knife_edge.step | ok | 1 / 7 | ok | ok | 9,467 | warn (0 / 411) | 33.0 | yes, 40 s |
| I02 | I/I02_overlapping_faces.step | ok | 1 / 8 | ok | refused: mesher_failed |  |  | 7.4 | yes, 11 s |
| J01 | J/J01_enclosure_lip_holes.step | ok | 1 / 18 | ok | ok | 94,180 | warn (0 / 6) | 18.0 | yes, 24 s |
| J02 | J/J02_ribbed_bracket_holes.step | ok | 1 / 17 | ok | ok | 12,599 | warn (0 / 5) | 9.9 | yes, 14 s |
| J03 | J/J03_tube_end_plate.step | ok | 1 / 5 | ok | ok | 123,781 | warn (0 / 8) | 23.3 | yes, 30 s |
| J07 | J/J07_bolted_flange_pair.step | ok | 36 / 259 | ok | ok | 98,060 | warn (0 / 58) | 53.7 | yes, 69 s |
| J04 | J/J04_stepped_tapered_plate.step | ok | 1 / 11 | ok | ok | 190,817 | pass (0 / 0) | 24.7 | yes, 32 s |
| J05 | J/J05_hopper_collar.step | ok | 1 / 14 | ok | ok | 53,524 | warn (0 / 6) | 13.3 | yes, 18 s |
| J06 | J/J06_plate_frame_boss.step | ok | 3 / 18 | ok | ok | 10,846 | warn (0 / 2) | 9.0 | yes, 13 s |

## Pilot models, through the adapter

62 files: 56 imported, 56 prepared, 52 meshed (verdicts: pass 3, warn 31, fail 18); 6458 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s |
|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller_gmn50.step | ok | 1 / 739 | ok | ok | 190,799 | fail (2 / 1853) | 377.5 |
| krc_actuator | krc_actuator.step | time limit |  |  |  |  |  | 600.1 |
| chess_clock | chess_clock.step | ok | 2 / 154 | ok | ok | 324,366 | warn (0 / 146) | 140.8 |
| knight | knight.step | ok | 1 / 28 | ok | ok | 94,085 | fail (58 / 166) | 60.0 |
| foxtrot_abstract_pca | foxtrot_abstract_pca.step | ok | 2 / 9 | ok | ok | 51,273 | warn (0 / 37) | 10.2 |
| foxtrot_cube_hole | foxtrot_cube_hole.step | ok | 1 / 7 | ok | ok | 21,669 | pass (0 / 0) | 7.4 |
| heatsink_w50_l100 | heatsink_w50_l100.step | ok | 13 / 78 | ok | ok | 70,244 | warn (0 / 22) | 15.8 |
| gt2_pulley_20t | gt2_pulley_20t.step | ok | 3 / 10 | ok | ok | 16,336 | warn (0 / 2) | 8.5 |
| chess_bishop | chess_bishop.step | ok | 1 / 28 | ok | refused: mesher_failed |  |  | 106.2 |
| chess_king | chess_king.step | ok | 1 / 33 | ok | ok | 88,015 | fail (32 / 31) | 32.2 |
| chess_pawn | chess_pawn.step | ok | 1 / 21 | ok | ok | 69,246 | fail (109 / 136) | 33.9 |
| chess_rook | chess_rook.step | ok | 1 / 41 | ok | ok | 37,437 | fail (33 / 84) | 20.1 |
| foxtrot_cuboid | foxtrot_cuboid.step | ok | 1 / 6 | ok | ok | 18,822 | pass (0 / 0) | 7.0 |
| so101_base | so101_base.step | ok | 1 / 572 | ok | ok | 92,123 | fail (9 / 1322) | 318.3 |
| so101_base_motor_holder | so101_base_motor_holder.step | ok | 1 / 173 | ok | ok | 736,119 | fail (84 / 109) | 115.3 |
| so101_moving_jaw | so101_moving_jaw.step | ok | 1 / 189 | ok | ok | 285,566 | fail (4 / 217) | 147.1 |
| so101_wrist_roll_follower | so101_wrist_roll_follower.step | ok | 1 / 237 | ok | ok | 372,721 | fail (7 / 286) | 202.0 |
| so101_handle | so101_handle.step | ok | 1 / 34 | ok | ok | 49,050 | warn (0 / 23) | 52.5 |
| so101_trigger | so101_trigger.step | ok | 1 / 83 | ok | ok | 52,092 | fail (2 / 21) | 38.9 |
| so101_wrist_roll_leader | so101_wrist_roll_leader.step | ok | 1 / 178 | ok | ok | 261,544 | warn (0 / 225) | 49.4 |
| so101_motor_holder_base | so101_motor_holder_base.step | ok | 1 / 204 | ok | ok | 65,873 | fail (82 / 165) | 134.5 |
| so101_motor_holder_wrist | so101_motor_holder_wrist.step | ok | 1 / 182 | ok | ok | 902,488 | fail (37 / 216) | 127.1 |
| so101_rotation_pitch | so101_rotation_pitch.step | ok | 1 / 229 | ok | ok | 331,848 | fail (30 / 184) | 62.1 |
| so101_assembly | so101_assembly.step | fault: handover_mismatch |  |  |  |  |  | 30.9 |
| so101_seeed_plate | so101_seeed_plate.step | ok | 1 / 37 | ok | ok | 32,744 | warn (0 / 5) | 11.9 |
| so101_under_arm | so101_under_arm.step | ok | 1 / 295 | ok | ok | 262,424 | fail (91 / 172) | 82.8 |
| so101_upper_arm | so101_upper_arm.step | ok | 1 / 326 | ok | ok | 531,772 | fail (19 / 61) | 91.9 |
| so101_waveshare_plate | so101_waveshare_plate.step | ok | 1 / 37 | ok | ok | 9,599 | warn (0 / 4) | 9.0 |
| so101_wrist_roll_pitch | so101_wrist_roll_pitch.step | fault: handover_mismatch |  |  |  |  |  | 2.3 |
| so_4040_base_mount | so_4040_base_mount.step | ok | 1 / 178 | ok | refused: mesher_failed |  |  | 48.5 |
| so_camera_wrist_mount | so_camera_wrist_mount.step | ok | 1 / 52 | ok | ok | 74,543 | warn (0 / 3) | 20.4 |
| so_d405_holder | so_d405_holder.step | ok | 1 / 286 | ok | ok | 503,485 | warn (0 / 275) | 164.2 |
| so_plug_camera_mount | so_plug_camera_mount.step | ok | 1 / 125 | ok | ok | 701,354 | fail (58 / 131) | 111.1 |
| odri_pulley_center | odri_pulley_center.step | ok | 1 / 76 | ok | ok | 100,819 | warn (0 / 19) | 23.5 |
| odri_pulley_motor | odri_pulley_motor.step | ok | 1 / 65 | ok | ok | 26,357 | warn (0 / 2) | 12.4 |
| odri_biped_6dof | odri_biped_6dof.step | fault: handover_mismatch |  |  |  |  |  | 63.9 |
| odri_foot_structure | odri_foot_structure.step | ok | 1 / 237 | ok | fault: handover_mismatch |  |  | 63.1 |
| odri_lower_leg_base | odri_lower_leg_base.step | ok | 1 / 329 | ok | ok | 264,416 | fail (37 / 386) | 161.9 |
| odri_lower_leg_fork | odri_lower_leg_fork.step | ok | 1 / 118 | ok | ok | 34,229 | fail (5 / 20) | 30.5 |
| fc_duct_circular_reduction | fc_duct_circular_reduction.step | ok | 2 / 16 | ok | ok | 15,171 | warn (0 / 7222) | 177.3 |
| fc_duct_circular_bend_reduction | fc_duct_circular_bend_reduction.step | ok | 4 / 16 | ok | ok | 12,567 | warn (0 / 6472) | 250.5 |
| fc_duct_chamfered_rect_bend | fc_duct_chamfered_rect_bend.step | ok | 2 / 52 | ok | ok | 20,509 | warn (0 / 8661) | 82.8 |
| fc_duct_extended_rect_bend | fc_duct_extended_rect_bend.step | ok | 4 / 76 | ok | refused: mesher_failed |  |  | 142.6 |
| fc_duct_radius_elbow_transition | fc_duct_radius_elbow_transition.step | ok | 3 / 49 | ok | ok | 7,852 | warn (0 / 4266) | 341.7 |
| fc_duct_rect_reduction | fc_duct_rect_reduction.step | ok | 4 / 52 | ok | ok | 472,636 | warn (0 / 8250) | 134.7 |
| fc_duct_rect_circular_bend | fc_duct_rect_circular_bend.step | fault: handover_mismatch |  |  |  |  |  | 0.9 |
| fc_duct_square_round_transition | fc_duct_square_round_transition.step | fault: handover_mismatch |  |  |  |  |  | 1.8 |
| fc_flange_dn15_fig130 | fc_flange_dn15_fig130.step | ok | 1 / 10 | ok | ok | 10,237 | warn (0 / 1) | 8.9 |
| fc_flange_dn15_stamped | fc_flange_dn15_stamped.step | ok | 1 / 19 | ok | ok | 190,977 | warn (0 / 13) | 57.0 |
| fc_pvc_elbow_32 | fc_pvc_elbow_32.step | ok | 1 / 22 | ok | ok | 144,464 | warn (0 / 5) | 49.3 |
| fc_pvc_tee_32 | fc_pvc_tee_32.step | ok | 1 / 25 | ok | ok | 88,229 | warn (0 / 2) | 17.7 |
| fc_water_tank_500l_flat | fc_water_tank_500l_flat.step | ok | 1 / 30 | ok | ok | 17,879 | warn (0 / 15) | 8.3 |
| fc_water_tank_500l | fc_water_tank_500l.step | ok | 1 / 13 | ok | ok | 244,957 | warn (0 / 1) | 28.0 |
| fc_racor | fc_racor.step | ok | 1 / 37 | ok | ok | 566,629 | warn (0 / 58) | 78.8 |
| fc_corner_bracket_2020 | fc_corner_bracket_2020.step | ok | 1 / 40 | ok | ok | 13,779 | pass (0 / 0) | 9.6 |
| fc_kfl08 | fc_kfl08.step | ok | 35 / 324 | ok | ok | 803,547 | warn (0 / 203) | 461.7 |
| fc_kp08 | fc_kp08.step | ok | 35 / 332 | ok | ok | 567,552 | warn (0 / 208) | 379.0 |
| fc_shf08 | fc_shf08.step | ok | 1 / 31 | ok | ok | 36,103 | warn (0 / 55) | 11.0 |
| fc_sk08 | fc_sk08.step | ok | 1 / 23 | ok | ok | 107,794 | warn (0 / 2) | 15.8 |
| fc_blower_50 | fc_blower_50.step | ok | 2 / 186 | ok | ok | 379,510 | warn (0 / 152) | 73.0 |
| fc_fan_40 | fc_fan_40.step | ok | 1 / 172 | ok | ok | 17,001 | warn (0 / 727) | 446.4 |
| fc_fan_50 | fc_fan_50.step | ok | 2 / 93 | ok | ok | 396,681 | warn (0 / 8) | 85.9 |

## Pilot models, the engine alone (its own deck, CalculiX)

47 of 62 models solvable (75.8 %): 62 imported, 47 meshed, 47 decks valid

| Model | Category | Import | Mesh | Verdict | Elements | Deck | CalculiX | Solvable | Time s | Why not |
|---|---|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller | yes | no |  |  | no | no | no | 24.6 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| krc_actuator | bolted_assembly | yes | no |  |  | no | no | no | 209.6 | mesh: Body 'ボード (4)' (volume 171) estimated at 1,611,225 tetrahedra (2,336,276 nodes) exceeds the per-part element cap of 500,000 tetrahedra (725,000 nodes). Its smal |
| chess_clock | general | yes | yes | warn | 10,682 | yes | yes | yes | 6.4 |  |
| knight | general | yes | yes | warn | 29,304 | yes | yes | yes | 27.5 |  |
| foxtrot_abstract_pca | general | yes | yes | pass | 3,686 | yes | yes | yes | 1.7 |  |
| foxtrot_cube_hole | general | yes | yes | pass | 20,526 | yes | yes | yes | 10.3 |  |
| heatsink_w50_l100 | general | yes | yes | warn | 23,518 | yes | yes | yes | 9.7 |  |
| gt2_pulley_20t | general | yes | yes | pass | 15,751 | yes | yes | yes | 7.7 |  |
| chess_bishop | general | yes | no |  |  | no | no | no | 12.4 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 8 surface 17 |
| chess_king | general | yes | yes | warn | 51,550 | yes | yes | yes | 42.6 |  |
| chess_pawn | general | yes | yes | warn | 27,019 | yes | yes | yes | 20.9 |  |
| chess_rook | general | yes | yes | warn | 44,128 | yes | yes | yes | 58.9 |  |
| foxtrot_cuboid | general | yes | yes | pass | 17,242 | yes | yes | yes | 9.1 |  |
| so101_base | general | yes | yes | warn | 82,745 | yes | yes | yes | 44.3 |  |
| so101_base_motor_holder | bracket | yes | yes | warn | 170,817 | yes | yes | yes | 104.2 |  |
| so101_moving_jaw | general | yes | no |  |  | no | no | no | 10.1 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| so101_wrist_roll_follower | general | yes | yes | warn | 139,581 | yes | yes | yes | 273.6 |  |
| so101_handle | general | yes | no |  |  | no | no | no | 7.1 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_trigger | general | yes | yes | warn | 28,237 | yes | yes | yes | 14.0 |  |
| so101_wrist_roll_leader | general | yes | no |  |  | no | no | no | 6.6 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_motor_holder_base | bracket | yes | yes | warn | 67,673 | yes | yes | yes | 37.9 |  |
| so101_motor_holder_wrist | bracket | yes | yes | warn | 73,235 | yes | yes | yes | 35.3 |  |
| so101_rotation_pitch | general | yes | yes | warn | 52,413 | yes | yes | yes | 36.3 |  |
| so101_assembly | bolted_assembly | yes | no |  |  | no | no | no | 350.8 | mesh: Volume meshing failed: The 1D mesh seems not to be forming a closed loop |
| so101_seeed_plate | bracket | yes | yes | warn | 16,407 | yes | yes | yes | 5.6 |  |
| so101_under_arm | general | yes | yes | warn | 42,401 | yes | yes | yes | 25.4 |  |
| so101_upper_arm | general | yes | yes | warn | 45,357 | yes | yes | yes | 24.8 |  |
| so101_waveshare_plate | bracket | yes | yes | pass | 9,872 | yes | yes | yes | 4.1 |  |
| so101_wrist_roll_pitch | general | yes | yes | warn | 15,974 | yes | yes | yes | 26.2 |  |
| so_4040_base_mount | bracket | yes | yes | warn | 131,549 | yes | yes | yes | 81.7 |  |
| so_camera_wrist_mount | bracket | yes | yes | pass | 71,341 | yes | yes | yes | 49.8 |  |
| so_d405_holder | bracket | yes | yes | warn | 153,644 | yes | yes | yes | 201.8 |  |
| so_plug_camera_mount | bracket | yes | yes | warn | 114,656 | yes | yes | yes | 68.7 |  |
| odri_pulley_center | general | yes | yes | warn | 103,293 | yes | yes | yes | 67.4 |  |
| odri_pulley_motor | general | yes | yes | pass | 25,989 | yes | yes | yes | 13.4 |  |
| odri_biped_6dof | bolted_assembly | yes | no |  |  | no | no | no | 328.8 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 5821 surface 5854 |
| odri_foot_structure | general | yes | yes | warn | 101,650 | yes | yes | yes | 70.7 |  |
| odri_lower_leg_base | general | yes | yes | warn | 115,534 | yes | yes | yes | 80.4 |  |
| odri_lower_leg_fork | general | yes | yes | warn | 29,133 | yes | yes | yes | 14.5 |  |
| fc_duct_circular_reduction | sheet_metal | yes | yes | warn | 15,143 | yes | yes | yes | 12.1 |  |
| fc_duct_circular_bend_reduction | sheet_metal | yes | no |  |  | no | no | no | 7.1 | mesh: no result (exit code -11): exit code -11 |
| fc_duct_chamfered_rect_bend | sheet_metal | yes | yes | warn | 20,433 | yes | yes | yes | 12.9 |  |
| fc_duct_extended_rect_bend | sheet_metal | yes | no |  |  | no | no | no | 5.9 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_radius_elbow_transition | sheet_metal | yes | no |  |  | no | no | no | 30.3 | mesh: no result (exit code -11): Warning : Fragments - BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo |
| fc_duct_rect_reduction | sheet_metal | yes | yes | warn | 17,943 | yes | yes | yes | 11.9 |  |
| fc_duct_rect_circular_bend | sheet_metal | yes | yes | warn | 717 | yes | yes | yes | 1.7 |  |
| fc_duct_square_round_transition | sheet_metal | yes | no |  |  | no | no | no | 35.9 | mesh: no result (exit code -11): exit code -11 |
| fc_flange_dn15_fig130 | pressure | yes | yes | pass | 8,397 | yes | yes | yes | 3.8 |  |
| fc_flange_dn15_stamped | pressure | yes | yes | warn | 121,706 | yes | yes | yes | 72.1 |  |
| fc_pvc_elbow_32 | pressure | yes | yes | warn | 96,116 | yes | yes | yes | 53.0 |  |
| fc_pvc_tee_32 | pressure | yes | yes | pass | 8,509 | yes | yes | yes | 3.7 |  |
| fc_water_tank_500l_flat | pressure | yes | yes | warn | 11,647 | yes | yes | yes | 5.7 |  |
| fc_water_tank_500l | pressure | yes | yes | warn | 32,992 | yes | yes | yes | 33.4 |  |
| fc_racor | pressure | yes | no |  |  | no | no | no | 3.3 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_corner_bracket_2020 | casting | yes | yes | pass | 13,173 | yes | yes | yes | 6.0 |  |
| fc_kfl08 | casting | yes | no |  |  | no | no | no | 110.8 | mesh: Volume meshing failed: Embedded edge node 750 is on the seam edge of surface 341 and no appropriate point could be found! |
| fc_kp08 | casting | yes | no |  |  | no | no | no | 360.7 | mesh: no result (exit code -11): Warning : 160 elements remain invalid in surface 49 |
| fc_shf08 | casting | yes | yes | warn | 10,916 | yes | yes | yes | 4.5 |  |
| fc_sk08 | casting | yes | yes | warn | 10,443 | yes | yes | yes | 3.8 |  |
| fc_blower_50 | impeller | yes | yes | warn | 67,367 | yes | yes | yes | 61.7 |  |
| fc_fan_40 | impeller | yes | yes | warn | 16,798 | yes | yes | yes | 8.2 |  |
| fc_fan_50 | impeller | yes | yes | warn | 21,700 | yes | yes | yes | 15.8 |  |
