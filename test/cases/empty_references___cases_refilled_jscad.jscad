function hole_extrude_1_outline_fn(){
    return CAG.circle({"center":[0,0],"radius":3})
.extrude({ offset: [0, 0, 1] });
}




                function refilled_case_fn() {
                    

                // creating part 3 of case refilled
                let refilled__part_3 = hole_extrude_1_outline_fn();

                // make sure that rotations are relative
                let refilled__part_3_bounds = refilled__part_3.getBounds();
                let refilled__part_3_x = refilled__part_3_bounds[0].x + (refilled__part_3_bounds[1].x - refilled__part_3_bounds[0].x) / 2
                let refilled__part_3_y = refilled__part_3_bounds[0].y + (refilled__part_3_bounds[1].y - refilled__part_3_bounds[0].y) / 2
                refilled__part_3 = translate([-refilled__part_3_x, -refilled__part_3_y, 0], refilled__part_3);
                refilled__part_3 = rotate([0,0,0], refilled__part_3);
                refilled__part_3 = translate([refilled__part_3_x, refilled__part_3_y, 0], refilled__part_3);

                refilled__part_3 = translate([0,0,0], refilled__part_3);
                let result = refilled__part_3;
                
            
                    return result;
                }
            
            
        
            function main() {
                return refilled_case_fn();
            }

        