# Engine corpus tier: the baseline

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49566891243.

## Engine corpus, through the adapter

55 files: 51 imported, 51 prepared, 49 meshed (verdicts: pass 32, warn 17); 662 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s | Light lane |
|---|---|---|---|---|---|---|---|---|---|
| A01 | A/A01_cube_100.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 7.4 | yes, 10 s |
| A02 | A/A02_cylinder_r25_h100.step | ok | 1 / 3 | ok | ok | 17,699 | pass (0 / 0) | 6.8 | yes, 9 s |
| A03 | A/A03_sphere_r50.step | ok | 1 / 1 | ok | ok | 16,814 | pass (0 / 0) | 6.7 | yes, 9 s |
| A04 | A/A04_tube_ri20_ro25_l200.step | ok | 1 / 4 | ok | ok | 8,180 | pass (0 / 0) | 6.5 | yes, 8 s |
| A05 | A/A05_torus_R60_r10.step | ok | 1 / 1 | ok | ok | 2,151 | pass (0 / 0) | 6.2 | yes, 8 s |
| A06 | A/A06_cantilever_200x20x20.step | ok | 1 / 6 | ok | ok | 2,051 | pass (0 / 0) | 5.9 | yes, 8 s |
| B01 | B/B01_thin_plate_1mm_slot.step | ok | 1 / 11 | ok | ok | 68,304 | warn (0 / 27) | 11.7 | yes, 14 s |
| B02 | B/B02_shelled_box_1p5.step | ok | 1 / 11 | ok | ok | 49,559 | warn (0 / 16) | 9.9 | yes, 12 s |
| B03 | B/B03_block_tiny_fillet_chamfer.step | ok | 1 / 10 | ok | ok | 104,287 | warn (0 / 128) | 22.1 | yes, 24 s |
| B04 | B/B04_plate_pinhole_sliver.step | ok | 1 / 13 | ok | ok | 17,695 | warn (0 / 60) | 22.4 | yes, 24 s |
| B05 | B/B05_selection_fixture.step | ok | 1 / 31 | ok | ok | 26,006 | pass (0 / 0) | 8.5 | yes, 10 s |
| C01 | C/C01_stack_touching.step | ok | 2 / 12 | ok | ok | 24,978 | pass (0 / 0) | 8.7 | yes, 11 s |
| C02 | C/C02_overlap_2mm.step | ok | 2 / 12 | ok | ok | 25,114 | pass (0 / 0) | 8.6 | yes, 11 s |
| C03 | C/C03_gaps_0p05_and_0p5.step | ok | 3 / 18 | ok | ok | 14,089 | pass (0 / 0) | 8.3 | yes, 10 s |
| C04 | C/C04_groups_tie_3body.step | ok | 3 / 20 | ok | ok | 9,055 | pass (0 / 0) | 10.1 | yes, 12 s |
| C05 | C/C05_pin_in_hole_clearance.step | ok | 3 / 16 | ok | ok | 8,732 | pass (0 / 0) | 8.1 | yes, 10 s |
| D01 | D/D01_bar_format_parity.step | ok | 1 / 7 | ok | ok | 3,842 | pass (0 / 0) | 6.3 | yes, 8 s |
| D02 | D/D02_cube_in_inches.step | ok | 1 / 6 | ok | ok | 31,826 | pass (0 / 0) | 7.5 | yes, 9 s |
| D03 | D/D03_cube_in_metres.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 7.6 | yes, 9 s |
| D04 | D/D04_open_shell_box.step | refused: open_sheet |  |  |  |  |  | 0.9 | yes, 1 s |
| E01 | E/E01_bracket_hole_moved.v1.step | ok | 2 / 16 | ok | ok | 5,665 | pass (0 / 0) | 7.8 | yes, 10 s |
| E01 | E/E01_bracket_hole_moved.v2.step | ok | 2 / 16 | ok | ok | 5,666 | pass (0 / 0) | 7.7 | yes, 10 s |
| E02 | E/E02_assembly_reordered.v1.step | ok | 3 / 15 | ok | ok | 5,516 | pass (0 / 0) | 7.8 | yes, 9 s |
| E02 | E/E02_assembly_reordered.v2.step | ok | 3 / 15 | ok | ok | 5,481 | pass (0 / 0) | 7.6 | yes, 9 s |
| E03 | E/E03_bracket_mm_vs_in.v1.step | ok | 2 / 14 | ok | ok | 5,753 | pass (0 / 0) | 7.5 | yes, 9 s |
| E03 | E/E03_bracket_mm_vs_in.v2.step | ok | 2 / 14 | ok | ok | 5,657 | pass (0 / 0) | 7.6 | yes, 9 s |
| E04 | E/E04_block_fillet_added.v1.step | ok | 2 / 12 | ok | ok | 19,150 | pass (0 / 0) | 7.9 | yes, 10 s |
| E04 | E/E04_block_fillet_added.v2.step | ok | 2 / 13 | ok | ok | 18,595 | pass (0 / 0) | 8.2 | yes, 10 s |
| F01 | F/F01_self_intersecting.step | ok | 1 / 9 | ok | refused: mesher_failed |  |  | 6.2 | yes, 8 s |
| F02 | F/F02_edge_contact_nonmanifold.step | ok | 2 / 12 | ok | ok | 12,713 | pass (0 / 0) | 7.9 | yes, 10 s |
| F03 | F/F03_perforated_block_100.step | ok | 1 / 106 | ok | ok | 809,553 | warn (0 / 44) | 99.1 | yes, 96 s |
| F04 | F/F04_needle_1000_to_1.step | ok | 1 / 6 | ok | ok | 12,096 | pass (0 / 0) | 7.3 | yes, 9 s |
| F05 | F/F05_corrupt_inputs.zero.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| F05 | F/F05_corrupt_inputs.truncated.step | refused: step_unreadable |  |  |  |  |  | 0.0 | yes, 0 s |
| F05 | F/F05_corrupt_inputs.png.step | refused: not_step |  |  |  |  |  | 0.0 | yes, 0 s |
| D06 | D/D06_named_assembly.step | ok | 3 / 16 | ok | ok | 2,979 | pass (0 / 0) | 7.2 | yes, 10 s |
| G03 | G/G03_block_strip_faces.step | ok | 1 / 11 | ok | ok | 12,683 | warn (0 / 106) | 16.8 | yes, 20 s |
| G01 | G/G01_instanced_assembly.step | ok | 19 / 212 | ok | ok | 62,522 | warn (0 / 5) | 24.9 | yes, 27 s |
| G02 | G/G02_block_defeature_fixture.step | ok | 1 / 37 | ok | ok | 99,806 | warn (0 / 7) | 25.0 | yes, 27 s |
| H01 | H/H01_stepped_shaft.step | ok | 1 / 7 | ok | ok | 5,101 | pass (0 / 0) | 6.0 | yes, 8 s |
| H02 | H/H02_flange_hub_bolt_holes.step | ok | 1 / 12 | ok | ok | 12,309 | warn (0 / 1) | 6.8 | yes, 9 s |
| H03 | H/H03_l_bracket_holes_both_legs.step | ok | 1 / 11 | ok | ok | 8,084 | pass (0 / 0) | 6.4 | yes, 8 s |
| H04 | H/H04_t_bracket.step | ok | 1 / 13 | ok | ok | 7,590 | pass (0 / 0) | 6.4 | yes, 9 s |
| H05 | H/H05_ribbed_plate.step | ok | 1 / 21 | ok | ok | 5,226 | warn (0 / 7) | 6.6 | yes, 8 s |
| H06 | H/H06_tapered_ring.step | ok | 1 / 4 | ok | ok | 9,314 | pass (0 / 0) | 6.3 | yes, 8 s |
| H07 | H/H07_plate_side_boss.step | ok | 1 / 11 | ok | ok | 51,534 | pass (0 / 0) | 9.0 | yes, 11 s |
| I01 | I/I01_block_knife_edge.step | ok | 1 / 7 | ok | ok | 9,467 | warn (0 / 411) | 17.3 | yes, 19 s |
| I02 | I/I02_overlapping_faces.step | ok | 1 / 8 | ok | refused: mesher_failed |  |  | 5.7 | yes, 7 s |
| J01 | J/J01_enclosure_lip_holes.step | ok | 1 / 18 | ok | ok | 94,180 | warn (0 / 6) | 14.8 | yes, 17 s |
| J02 | J/J02_ribbed_bracket_holes.step | ok | 1 / 17 | ok | ok | 12,599 | warn (0 / 5) | 7.9 | yes, 10 s |
| J03 | J/J03_tube_end_plate.step | ok | 1 / 5 | ok | ok | 123,781 | warn (0 / 8) | 20.1 | yes, 22 s |
| J07 | J/J07_bolted_flange_pair.step | ok | 36 / 329 | ok | ok | 101,600 | warn (0 / 9) | 68.0 | yes, 73 s |
| J04 | J/J04_stepped_tapered_plate.step | ok | 1 / 11 | ok | ok | 190,817 | pass (0 / 0) | 21.9 | yes, 23 s |
| J05 | J/J05_hopper_collar.step | ok | 1 / 14 | ok | ok | 53,524 | warn (0 / 6) | 11.2 | yes, 13 s |
| J06 | J/J06_plate_frame_boss.step | ok | 3 / 20 | ok | ok | 10,800 | warn (0 / 1) | 10.6 | yes, 12 s |

## Pilot models, through the adapter

62 files: 57 imported, 57 prepared, 54 meshed (verdicts: pass 5, warn 31, fail 18); 6056 s in the jobs

| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements | Verdict (failed / warned) | Time s |
|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller_gmn50.step | ok | 1 / 739 | ok | ok | 190,799 | fail (2 / 1853) | 289.0 |
| krc_actuator | krc_actuator.step | time limit |  |  |  |  |  | 600.1 |
| chess_clock | chess_clock.step | ok | 2 / 154 | ok | ok | 324,366 | warn (0 / 146) | 107.2 |
| knight | knight.step | ok | 1 / 28 | ok | ok | 94,085 | fail (58 / 166) | 53.1 |
| foxtrot_abstract_pca | foxtrot_abstract_pca.step | ok | 2 / 10 | ok | ok | 54,072 | pass (0 / 0) | 12.8 |
| foxtrot_cube_hole | foxtrot_cube_hole.step | ok | 1 / 7 | ok | ok | 21,669 | pass (0 / 0) | 7.0 |
| heatsink_w50_l100 | heatsink_w50_l100.step | ok | 13 / 78 | ok | ok | 70,244 | warn (0 / 22) | 16.9 |
| gt2_pulley_20t | gt2_pulley_20t.step | ok | 3 / 14 | ok | ok | 16,267 | pass (0 / 0) | 11.0 |
| chess_bishop | chess_bishop.step | ok | 1 / 28 | ok | refused: mesher_failed |  |  | 204.9 |
| chess_king | chess_king.step | ok | 1 / 33 | ok | ok | 88,015 | fail (32 / 31) | 21.9 |
| chess_pawn | chess_pawn.step | ok | 1 / 21 | ok | ok | 69,246 | fail (108 / 138) | 28.6 |
| chess_rook | chess_rook.step | ok | 1 / 41 | ok | ok | 37,437 | fail (31 / 85) | 15.1 |
| foxtrot_cuboid | foxtrot_cuboid.step | ok | 1 / 6 | ok | ok | 18,822 | pass (0 / 0) | 6.8 |
| so101_base | so101_base.step | ok | 1 / 572 | ok | ok | 92,123 | fail (9 / 1322) | 170.2 |
| so101_base_motor_holder | so101_base_motor_holder.step | ok | 1 / 173 | ok | ok | 736,119 | fail (84 / 109) | 98.9 |
| so101_moving_jaw | so101_moving_jaw.step | ok | 1 / 189 | ok | ok | 285,566 | fail (4 / 217) | 122.1 |
| so101_wrist_roll_follower | so101_wrist_roll_follower.step | ok | 1 / 237 | ok | ok | 372,721 | fail (7 / 286) | 172.9 |
| so101_handle | so101_handle.step | ok | 1 / 34 | ok | ok | 49,050 | warn (0 / 23) | 46.0 |
| so101_trigger | so101_trigger.step | ok | 1 / 83 | ok | ok | 52,092 | fail (2 / 21) | 33.1 |
| so101_wrist_roll_leader | so101_wrist_roll_leader.step | ok | 1 / 178 | ok | ok | 261,544 | warn (0 / 225) | 49.1 |
| so101_motor_holder_base | so101_motor_holder_base.step | ok | 1 / 204 | ok | ok | 65,873 | fail (82 / 165) | 98.3 |
| so101_motor_holder_wrist | so101_motor_holder_wrist.step | ok | 1 / 182 | ok | ok | 902,488 | fail (37 / 216) | 121.9 |
| so101_rotation_pitch | so101_rotation_pitch.step | ok | 1 / 229 | ok | ok | 331,848 | fail (30 / 184) | 57.3 |
| so101_assembly | so101_assembly.step | fault: handover_mismatch |  |  |  |  |  | 43.2 |
| so101_seeed_plate | so101_seeed_plate.step | ok | 1 / 37 | ok | ok | 32,744 | warn (0 / 5) | 10.9 |
| so101_under_arm | so101_under_arm.step | ok | 1 / 295 | ok | ok | 262,424 | fail (91 / 172) | 75.3 |
| so101_upper_arm | so101_upper_arm.step | ok | 1 / 326 | ok | ok | 531,772 | fail (19 / 61) | 88.3 |
| so101_waveshare_plate | so101_waveshare_plate.step | ok | 1 / 37 | ok | ok | 9,599 | warn (0 / 4) | 8.6 |
| so101_wrist_roll_pitch | so101_wrist_roll_pitch.step | fault: handover_mismatch |  |  |  |  |  | 2.1 |
| so_4040_base_mount | so_4040_base_mount.step | ok | 1 / 178 | ok | refused: mesher_failed |  |  | 26.9 |
| so_camera_wrist_mount | so_camera_wrist_mount.step | ok | 1 / 52 | ok | ok | 74,543 | warn (0 / 4) | 16.1 |
| so_d405_holder | so_d405_holder.step | ok | 1 / 286 | ok | ok | 503,485 | warn (0 / 275) | 139.4 |
| so_plug_camera_mount | so_plug_camera_mount.step | ok | 1 / 125 | ok | ok | 701,354 | fail (58 / 132) | 99.1 |
| odri_pulley_center | odri_pulley_center.step | ok | 1 / 76 | ok | ok | 100,819 | warn (0 / 19) | 19.3 |
| odri_pulley_motor | odri_pulley_motor.step | ok | 1 / 65 | ok | ok | 26,357 | warn (0 / 2) | 10.4 |
| odri_biped_6dof | odri_biped_6dof.step | time limit |  |  |  |  |  | 600.2 |
| odri_foot_structure | odri_foot_structure.step | ok | 1 / 237 | ok | ok | 187,420 | warn (0 / 427) | 48.9 |
| odri_lower_leg_base | odri_lower_leg_base.step | ok | 1 / 329 | ok | ok | 264,416 | fail (38 / 391) | 129.3 |
| odri_lower_leg_fork | odri_lower_leg_fork.step | ok | 1 / 118 | ok | ok | 34,229 | fail (5 / 20) | 25.0 |
| fc_duct_circular_reduction | fc_duct_circular_reduction.step | ok | 2 / 16 | ok | ok | 15,171 | warn (0 / 7222) | 136.2 |
| fc_duct_circular_bend_reduction | fc_duct_circular_bend_reduction.step | ok | 4 / 16 | ok | ok | 12,567 | warn (0 / 6472) | 205.7 |
| fc_duct_chamfered_rect_bend | fc_duct_chamfered_rect_bend.step | ok | 2 / 52 | ok | ok | 20,509 | warn (0 / 8661) | 63.0 |
| fc_duct_extended_rect_bend | fc_duct_extended_rect_bend.step | ok | 4 / 76 | ok | refused: mesher_failed |  |  | 113.9 |
| fc_duct_radius_elbow_transition | fc_duct_radius_elbow_transition.step | ok | 3 / 49 | ok | ok | 7,852 | warn (0 / 4266) | 245.4 |
| fc_duct_rect_reduction | fc_duct_rect_reduction.step | ok | 4 / 52 | ok | ok | 472,636 | warn (0 / 8250) | 121.5 |
| fc_duct_rect_circular_bend | fc_duct_rect_circular_bend.step | ok | 2 / 14 | ok | ok | 126,509 | warn (0 / 38) | 19.3 |
| fc_duct_square_round_transition | fc_duct_square_round_transition.step | fault: handover_mismatch |  |  |  |  |  | 1.6 |
| fc_flange_dn15_fig130 | fc_flange_dn15_fig130.step | ok | 1 / 10 | ok | ok | 10,237 | warn (0 / 1) | 7.9 |
| fc_flange_dn15_stamped | fc_flange_dn15_stamped.step | ok | 1 / 19 | ok | ok | 190,977 | warn (0 / 13) | 26.5 |
| fc_pvc_elbow_32 | fc_pvc_elbow_32.step | ok | 1 / 22 | ok | ok | 144,464 | warn (0 / 5) | 21.5 |
| fc_pvc_tee_32 | fc_pvc_tee_32.step | ok | 1 / 25 | ok | ok | 88,229 | warn (0 / 2) | 17.5 |
| fc_water_tank_500l_flat | fc_water_tank_500l_flat.step | ok | 1 / 30 | ok | ok | 17,879 | warn (0 / 15) | 8.1 |
| fc_water_tank_500l | fc_water_tank_500l.step | ok | 1 / 13 | ok | ok | 244,957 | warn (0 / 1) | 27.5 |
| fc_racor | fc_racor.step | ok | 1 / 37 | ok | ok | 566,629 | warn (0 / 58) | 77.0 |
| fc_corner_bracket_2020 | fc_corner_bracket_2020.step | ok | 1 / 40 | ok | ok | 13,779 | pass (0 / 0) | 9.1 |
| fc_kfl08 | fc_kfl08.step | ok | 35 / 324 | ok | ok | 803,547 | warn (0 / 203) | 469.9 |
| fc_kp08 | fc_kp08.step | ok | 35 / 332 | ok | ok | 567,552 | warn (0 / 208) | 421.0 |
| fc_shf08 | fc_shf08.step | ok | 1 / 31 | ok | ok | 36,103 | warn (0 / 55) | 10.5 |
| fc_sk08 | fc_sk08.step | ok | 1 / 23 | ok | ok | 107,794 | warn (0 / 2) | 15.2 |
| fc_blower_50 | fc_blower_50.step | ok | 2 / 186 | ok | ok | 379,510 | warn (0 / 152) | 72.3 |
| fc_fan_40 | fc_fan_40.step | ok | 1 / 172 | ok | ok | 17,001 | warn (0 / 727) | 195.6 |
| fc_fan_50 | fc_fan_50.step | ok | 2 / 93 | ok | ok | 396,681 | warn (0 / 8) | 82.5 |

## Pilot models, the engine alone (its own deck, CalculiX)

48 of 62 models solvable (77.4 %): 62 imported, 48 meshed, 48 decks valid

| Model | Category | Import | Mesh | Verdict | Elements | Deck | CalculiX | Solvable | Time s | Why not |
|---|---|---|---|---|---|---|---|---|---|---|
| impeller_gmn50 | impeller | yes | yes | warn | 42,225 | yes | yes | yes | 48.0 |  |
| krc_actuator | bolted_assembly | yes | no |  |  | no | no | no | 186.9 | mesh: Body 'ボード (4)' (volume 171) estimated at 1,612,490 tetrahedra (2,338,110 nodes) exceeds the per-part element cap of 500,000 tetrahedra (725,000 nodes). Its smal |
| chess_clock | general | yes | yes | warn | 10,662 | yes | yes | yes | 6.0 |  |
| knight | general | yes | yes | warn | 28,554 | yes | yes | yes | 24.0 |  |
| foxtrot_abstract_pca | general | yes | yes | pass | 3,686 | yes | yes | yes | 1.6 |  |
| foxtrot_cube_hole | general | yes | yes | pass | 20,684 | yes | yes | yes | 9.6 |  |
| heatsink_w50_l100 | general | yes | yes | warn | 23,513 | yes | yes | yes | 9.5 |  |
| gt2_pulley_20t | general | yes | yes | pass | 15,667 | yes | yes | yes | 7.3 |  |
| chess_bishop | general | yes | no |  |  | no | no | no | 11.7 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 8 surface 17 |
| chess_king | general | yes | yes | warn | 51,507 | yes | yes | yes | 39.3 |  |
| chess_pawn | general | yes | yes | warn | 27,167 | yes | yes | yes | 20.6 |  |
| chess_rook | general | yes | yes | warn | 44,128 | yes | yes | yes | 59.7 |  |
| foxtrot_cuboid | general | yes | yes | pass | 17,107 | yes | yes | yes | 8.7 |  |
| so101_base | general | yes | yes | warn | 82,718 | yes | yes | yes | 42.7 |  |
| so101_base_motor_holder | bracket | yes | yes | warn | 170,746 | yes | yes | yes | 102.3 |  |
| so101_moving_jaw | general | yes | no |  |  | no | no | no | 9.8 | mesh: no result (exit code -11): Warning : Boolean fragments skipped - too few arguments |
| so101_wrist_roll_follower | general | yes | yes | warn | 139,430 | yes | yes | yes | 260.7 |  |
| so101_handle | general | yes | no |  |  | no | no | no | 6.8 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_trigger | general | yes | yes | warn | 28,188 | yes | yes | yes | 12.9 |  |
| so101_wrist_roll_leader | general | yes | no |  |  | no | no | no | 6.4 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| so101_motor_holder_base | bracket | yes | yes | warn | 68,142 | yes | yes | yes | 33.9 |  |
| so101_motor_holder_wrist | bracket | yes | yes | warn | 73,372 | yes | yes | yes | 32.3 |  |
| so101_rotation_pitch | general | yes | yes | warn | 52,403 | yes | yes | yes | 33.0 |  |
| so101_assembly | bolted_assembly | yes | no |  |  | no | no | no | 337.8 | mesh: Volume meshing failed: The 1D mesh seems not to be forming a closed loop |
| so101_seeed_plate | bracket | yes | yes | warn | 16,394 | yes | yes | yes | 5.5 |  |
| so101_under_arm | general | yes | yes | warn | 42,280 | yes | yes | yes | 23.9 |  |
| so101_upper_arm | general | yes | yes | warn | 45,400 | yes | yes | yes | 24.3 |  |
| so101_waveshare_plate | bracket | yes | yes | pass | 9,873 | yes | yes | yes | 4.0 |  |
| so101_wrist_roll_pitch | general | yes | yes | warn | 15,974 | yes | yes | yes | 25.6 |  |
| so_4040_base_mount | bracket | yes | yes | warn | 131,565 | yes | yes | yes | 85.2 |  |
| so_camera_wrist_mount | bracket | yes | yes | pass | 71,568 | yes | yes | yes | 45.9 |  |
| so_d405_holder | bracket | yes | yes | warn | 153,204 | yes | yes | yes | 189.8 |  |
| so_plug_camera_mount | bracket | yes | yes | warn | 114,419 | yes | yes | yes | 60.8 |  |
| odri_pulley_center | general | yes | yes | warn | 103,436 | yes | yes | yes | 67.3 |  |
| odri_pulley_motor | general | yes | yes | pass | 26,236 | yes | yes | yes | 12.5 |  |
| odri_biped_6dof | bolted_assembly | yes | no |  |  | no | no | no | 314.7 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 5821 surface 5854 |
| odri_foot_structure | general | yes | yes | warn | 101,243 | yes | yes | yes | 66.2 |  |
| odri_lower_leg_base | general | yes | yes | warn | 115,667 | yes | yes | yes | 71.1 |  |
| odri_lower_leg_fork | general | yes | yes | warn | 29,022 | yes | yes | yes | 13.8 |  |
| fc_duct_circular_reduction | sheet_metal | yes | yes | warn | 15,151 | yes | yes | yes | 11.4 |  |
| fc_duct_circular_bend_reduction | sheet_metal | yes | no |  |  | no | no | no | 10.4 | mesh: Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 1 surface 2 |
| fc_duct_chamfered_rect_bend | sheet_metal | yes | yes | warn | 20,449 | yes | yes | yes | 13.0 |  |
| fc_duct_extended_rect_bend | sheet_metal | yes | no |  |  | no | no | no | 5.7 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_duct_radius_elbow_transition | sheet_metal | yes | no |  |  | no | no | no | 29.9 | mesh: no result (exit code -11): Warning : Fragments - BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo_AlertTooSmallEdge BOPAlgo |
| fc_duct_rect_reduction | sheet_metal | yes | yes | warn | 17,936 | yes | yes | yes | 11.5 |  |
| fc_duct_rect_circular_bend | sheet_metal | yes | yes | warn | 717 | yes | yes | yes | 1.7 |  |
| fc_duct_square_round_transition | sheet_metal | yes | no |  |  | no | no | no | 35.0 | mesh: no result (exit code -11): exit code -11 |
| fc_flange_dn15_fig130 | pressure | yes | yes | pass | 8,397 | yes | yes | yes | 3.5 |  |
| fc_flange_dn15_stamped | pressure | yes | yes | warn | 121,286 | yes | yes | yes | 70.2 |  |
| fc_pvc_elbow_32 | pressure | yes | yes | warn | 96,008 | yes | yes | yes | 51.2 |  |
| fc_pvc_tee_32 | pressure | yes | yes | pass | 8,509 | yes | yes | yes | 3.6 |  |
| fc_water_tank_500l_flat | pressure | yes | yes | warn | 11,647 | yes | yes | yes | 5.7 |  |
| fc_water_tank_500l | pressure | yes | yes | warn | 32,997 | yes | yes | yes | 30.4 |  |
| fc_racor | pressure | yes | no |  |  | no | no | no | 3.1 | mesh: Volume meshing failed: PLC Error:  A segment and a facet intersect at point |
| fc_corner_bracket_2020 | casting | yes | yes | pass | 13,230 | yes | yes | yes | 5.9 |  |
| fc_kfl08 | casting | yes | no |  |  | no | no | no | 120.8 | mesh: Volume meshing failed: Embedded edge node 750 is on the seam edge of surface 341 and no appropriate point could be found! |
| fc_kp08 | casting | yes | no |  |  | no | no | no | 379.0 | mesh: no result (exit code -11): Warning : 160 elements remain invalid in surface 49 |
| fc_shf08 | casting | yes | yes | warn | 10,916 | yes | yes | yes | 4.7 |  |
| fc_sk08 | casting | yes | yes | warn | 10,450 | yes | yes | yes | 4.0 |  |
| fc_blower_50 | impeller | yes | yes | warn | 67,526 | yes | yes | yes | 66.7 |  |
| fc_fan_40 | impeller | yes | yes | warn | 16,787 | yes | yes | yes | 8.3 |  |
| fc_fan_50 | impeller | yes | yes | warn | 21,597 | yes | yes | yes | 16.9 |  |
