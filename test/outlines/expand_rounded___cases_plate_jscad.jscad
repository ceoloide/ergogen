function grown_extrude_1_outline_fn(){
    return new CSG.Path2D([[7,7],[7,8]]).appendArc([3,12],{"radius":4,"clockwise":false,"large":false}).appendPoint([-3,12]).appendArc([-7,8],{"radius":4,"clockwise":false,"large":false}).appendPoint([-7,7]).appendArc([-5,5],{"radius":2,"clockwise":false,"large":false}).appendPoint([5,5]).appendArc([7,7],{"radius":2,"clockwise":false,"large":false}).close().innerToCAG()
.extrude({ offset: [0, 0, 1] });
}




                function plate_case_fn() {
                    

                // creating part 0 of case plate
                let plate__part_0 = grown_extrude_1_outline_fn();

                // make sure that rotations are relative
                let plate__part_0_bounds = plate__part_0.getBounds();
                let plate__part_0_x = plate__part_0_bounds[0].x + (plate__part_0_bounds[1].x - plate__part_0_bounds[0].x) / 2
                let plate__part_0_y = plate__part_0_bounds[0].y + (plate__part_0_bounds[1].y - plate__part_0_bounds[0].y) / 2
                plate__part_0 = translate([-plate__part_0_x, -plate__part_0_y, 0], plate__part_0);
                plate__part_0 = rotate([0,0,0], plate__part_0);
                plate__part_0 = translate([plate__part_0_x, plate__part_0_y, 0], plate__part_0);

                plate__part_0 = translate([0,0,0], plate__part_0);
                let result = plate__part_0;
                
            
                    return result;
                }
            
            
        
            function main() {
                return plate_case_fn();
            }

        