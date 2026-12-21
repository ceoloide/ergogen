function sliver_ref_small_in_extrude_1_outline_fn(){
    return new CSG.Path2D([[7.7408929,15.0237357],[3.8485284,11.1313712]]).appendPoint([5.1459832,12.861311]).appendPoint([7.7408929,15.0237357]).close().innerToCAG()
.extrude({ offset: [0, 0, 1] });
}




                function sliver_plate_case_fn() {
                    

                // creating part 0 of case sliver_plate
                let sliver_plate__part_0 = sliver_ref_small_in_extrude_1_outline_fn();

                // make sure that rotations are relative
                let sliver_plate__part_0_bounds = sliver_plate__part_0.getBounds();
                let sliver_plate__part_0_x = sliver_plate__part_0_bounds[0].x + (sliver_plate__part_0_bounds[1].x - sliver_plate__part_0_bounds[0].x) / 2
                let sliver_plate__part_0_y = sliver_plate__part_0_bounds[0].y + (sliver_plate__part_0_bounds[1].y - sliver_plate__part_0_bounds[0].y) / 2
                sliver_plate__part_0 = translate([-sliver_plate__part_0_x, -sliver_plate__part_0_y, 0], sliver_plate__part_0);
                sliver_plate__part_0 = rotate([0,0,0], sliver_plate__part_0);
                sliver_plate__part_0 = translate([sliver_plate__part_0_x, sliver_plate__part_0_y, 0], sliver_plate__part_0);

                sliver_plate__part_0 = translate([0,0,0], sliver_plate__part_0);
                let result = sliver_plate__part_0;
                
            
                    return result;
                }
            
            
        
            function main() {
                return sliver_plate_case_fn();
            }

        