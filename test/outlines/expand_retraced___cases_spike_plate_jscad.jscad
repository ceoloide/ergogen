function spike_in_extrude_1_outline_fn(){
    return new CSG.Path2D([[-9.6566281,-0.5550666],[-2.1611649,-2.4289324]]).appendPoint([-4.9307481,2.0024008]).appendArc([-5.6912273,2.2773626],{"radius":1,"clockwise":true,"large":false}).appendPoint([-9.6566281,-0.5550666]).close().innerToCAG()
.extrude({ offset: [0, 0, 1] });
}




                function spike_plate_case_fn() {
                    

                // creating part 0 of case spike_plate
                let spike_plate__part_0 = spike_in_extrude_1_outline_fn();

                // make sure that rotations are relative
                let spike_plate__part_0_bounds = spike_plate__part_0.getBounds();
                let spike_plate__part_0_x = spike_plate__part_0_bounds[0].x + (spike_plate__part_0_bounds[1].x - spike_plate__part_0_bounds[0].x) / 2
                let spike_plate__part_0_y = spike_plate__part_0_bounds[0].y + (spike_plate__part_0_bounds[1].y - spike_plate__part_0_bounds[0].y) / 2
                spike_plate__part_0 = translate([-spike_plate__part_0_x, -spike_plate__part_0_y, 0], spike_plate__part_0);
                spike_plate__part_0 = rotate([0,0,0], spike_plate__part_0);
                spike_plate__part_0 = translate([spike_plate__part_0_x, spike_plate__part_0_y, 0], spike_plate__part_0);

                spike_plate__part_0 = translate([0,0,0], spike_plate__part_0);
                let result = spike_plate__part_0;
                
            
                    return result;
                }
            
            
        
            function main() {
                return spike_plate_case_fn();
            }

        