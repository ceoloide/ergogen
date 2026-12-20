function line_in_extrude_1_outline_fn(){
    return new CSG.Path2D([[0,1],[10,1]]).appendArc([10,-1],{"radius":1,"clockwise":true,"large":false}).appendPoint([0,-1]).appendArc([0,1],{"radius":1,"clockwise":true,"large":false}).close().innerToCAG()
.extrude({ offset: [0, 0, 1] });
}




                function line_plate_case_fn() {
                    

                // creating part 0 of case line_plate
                let line_plate__part_0 = line_in_extrude_1_outline_fn();

                // make sure that rotations are relative
                let line_plate__part_0_bounds = line_plate__part_0.getBounds();
                let line_plate__part_0_x = line_plate__part_0_bounds[0].x + (line_plate__part_0_bounds[1].x - line_plate__part_0_bounds[0].x) / 2
                let line_plate__part_0_y = line_plate__part_0_bounds[0].y + (line_plate__part_0_bounds[1].y - line_plate__part_0_bounds[0].y) / 2
                line_plate__part_0 = translate([-line_plate__part_0_x, -line_plate__part_0_y, 0], line_plate__part_0);
                line_plate__part_0 = rotate([0,0,0], line_plate__part_0);
                line_plate__part_0 = translate([line_plate__part_0_x, line_plate__part_0_y, 0], line_plate__part_0);

                line_plate__part_0 = translate([0,0,0], line_plate__part_0);
                let result = line_plate__part_0;
                
            
                    return result;
                }
            
            
        
            function main() {
                return line_plate_case_fn();
            }

        